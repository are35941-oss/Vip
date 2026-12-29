import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface NativeSshxProcess {
  id: string;
  vpsId: string;
  ownerId: string;
  url: string | null;
  status: 'starting' | 'running' | 'stopped' | 'error';
  startedAt: string;
  lastError: string | null;
  proc: ChildProcess;
}

const nativeSessions = new Map<string, NativeSshxProcess>();

const INSTALL_BIN_DIR = '/tmp/rackline-bin';
const ANSI_REGEX = /\x1b\[[0-9;?]*[a-zA-Z]/g;
const SSHX_URL_REGEX = /https:\/\/sshx\.io\/s\/[a-zA-Z0-9_#,\-]+/;

export function findSshxBinary(): string | null {
  const candidates = [
    '/usr/local/bin/sshx',
    '/usr/bin/sshx',
    path.join(INSTALL_BIN_DIR, 'sshx'),
    path.join(process.cwd(), 'bin', 'sshx'),
  ];
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(':')) {
    if (!dir) continue;
    const candidate = `${dir}/sshx`;
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export async function ensureSshxBinary(): Promise<string> {
  const existing = findSshxBinary();
  if (existing) return existing;

  if (os.platform() !== 'linux') {
    throw new Error('Automatic sshx binary installation is only supported on Linux hosts.');
  }

  const machine = os.arch();
  const arch = machine === 'arm64' ? 'aarch64' : machine === 'x64' ? 'x86_64' : null;
  if (!arch) {
    throw new Error(`Unsupported CPU architecture for sshx: ${machine}`);
  }

  fs.mkdirSync(INSTALL_BIN_DIR, { recursive: true });
  const targetBin = path.join(INSTALL_BIN_DIR, 'sshx');
  const tmpTar = path.join(INSTALL_BIN_DIR, `sshx-${Date.now()}.tar.gz`);
  const url = `https://s3.amazonaws.com/sshx/sshx-${arch}-unknown-linux-musl.tar.gz`;

  try {
    await execFileAsync('curl', ['-fsSL', url, '-o', tmpTar], { timeout: 25000 });
    await execFileAsync('tar', ['-xzf', tmpTar, '-C', INSTALL_BIN_DIR], { timeout: 10000 });
    fs.chmodSync(targetBin, 0o755);
  } finally {
    if (fs.existsSync(tmpTar)) {
      fs.unlinkSync(tmpTar);
    }
  }

  if (!fs.existsSync(targetBin)) {
    throw new Error('Downloaded sshx archive but binary was not found.');
  }
  return targetBin;
}

export function getNativeSshxStatus(vpsId: string, ownerId: string) {
  for (const session of nativeSessions.values()) {
    if (session.vpsId === vpsId && session.ownerId === ownerId && session.status !== 'stopped') {
      return {
        id: session.id,
        vpsId: session.vpsId,
        url: session.url,
        status: session.status,
        startedAt: session.startedAt,
        lastError: session.lastError,
      };
    }
  }
  return null;
}

export async function startNativeSshx(params: {
  id: string;
  vpsId: string;
  ownerId: string;
  workspaceRoot: string;
}): Promise<{ id: string; url: string | null; status: string; lastError: string | null }> {
  const existing = getNativeSshxStatus(params.vpsId, params.ownerId);
  if (existing && (existing.status === 'running' || existing.status === 'starting')) {
    return existing;
  }

  const bin = await ensureSshxBinary();

  // Strip application secrets before launching an interactive shell session
  const cleanEnv = {
    PATH: `${INSTALL_BIN_DIR}:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}`,
    HOME: params.workspaceRoot,
    TERM: 'xterm-256color',
    LANG: 'C.UTF-8',
    SHELL: '/bin/bash',
    NO_COLOR: '1',
  };

  // Use script PTY wrapper when available so sshx immediately prints and flushes its live URL
  const useScriptPty = fs.existsSync('/usr/bin/script');
  const child = useScriptPty
    ? spawn('/usr/bin/script', ['-qec', bin, '/dev/null'], {
        cwd: params.workspaceRoot,
        shell: false,
        env: cleanEnv,
      })
    : spawn(bin, [], {
        cwd: params.workspaceRoot,
        shell: false,
        env: cleanEnv,
      });

  const record: NativeSshxProcess = {
    id: params.id,
    vpsId: params.vpsId,
    ownerId: params.ownerId,
    url: null,
    status: 'starting',
    startedAt: new Date().toISOString(),
    lastError: null,
    proc: child,
  };
  nativeSessions.set(params.id, record);

  const parseChunk = (buf: Buffer) => {
    const cleanText = buf.toString('utf8').replace(ANSI_REGEX, '');
    const match = cleanText.match(SSHX_URL_REGEX);
    if (match && !record.url) {
      record.url = match[0].replace(/[.,;]+$/, '');
      record.status = 'running';
    }
  };

  child.stdout?.on('data', parseChunk);
  child.stderr?.on('data', (buf: Buffer) => {
    parseChunk(buf);
    const msg = buf.toString('utf8').replace(ANSI_REGEX, '').trim();
    if (msg && !record.url) {
      record.lastError = msg.slice(0, 240);
    }
  });

  child.on('exit', () => {
    record.status = 'stopped';
    nativeSessions.delete(params.id);
  });

  child.on('error', (err) => {
    record.status = 'error';
    record.lastError = err.message;
  });

  // Wait up to 12 seconds for sshx to print its live session URL
  await new Promise<void>((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (
        record.url ||
        record.status === 'stopped' ||
        record.status === 'error' ||
        Date.now() - started > 12000
      ) {
        clearInterval(timer);
        resolve();
      }
    }, 150);
  });

  return {
    id: record.id,
    url: record.url,
    status: record.status,
    lastError: record.lastError,
  };
}

export function stopNativeSshx(id: string, ownerId: string): boolean {
  const session = nativeSessions.get(id);
  if (!session || session.ownerId !== ownerId) return false;
  try {
    session.proc.kill('SIGTERM');
  } catch {
    // already stopped
  }
  session.status = 'stopped';
  nativeSessions.delete(id);
  return true;
}

export function stopAllNativeSshx(): void {
  for (const session of nativeSessions.values()) {
    try {
      session.proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  nativeSessions.clear();
}
