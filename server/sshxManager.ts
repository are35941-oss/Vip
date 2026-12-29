import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';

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

const SSHX_URL_REGEX = /https:\/\/sshx\.io\/s\/[a-zA-Z0-9_#\-]+/;

export function findSshxBinary(): string | null {
  const candidates = ['/usr/local/bin/sshx', '/usr/bin/sshx'];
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

  const bin = findSshxBinary();
  if (!bin) {
    throw new Error(
      'Native sshx binary is not installed on this host. Deploy using the included Dockerfile on Railway to install real sshx automatically.',
    );
  }

  // Strip application secrets before launching an interactive shell session
  const child = spawn(bin, [], {
    cwd: params.workspaceRoot,
    shell: false,
    env: {
      PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
      HOME: params.workspaceRoot,
      TERM: 'xterm-256color',
      LANG: 'C.UTF-8',
      SHELL: '/bin/bash',
    },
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
    const text = buf.toString('utf8');
    const match = text.match(SSHX_URL_REGEX);
    if (match && !record.url) {
      record.url = match[0];
      record.status = 'running';
    }
  };

  child.stdout?.on('data', parseChunk);
  child.stderr?.on('data', (buf: Buffer) => {
    parseChunk(buf);
    const msg = buf.toString('utf8').trim();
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

  // Wait up to 8 seconds for sshx to print its live session URL
  await new Promise<void>((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (record.url || record.status === 'stopped' || record.status === 'error' || Date.now() - started > 8000) {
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
