import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import ssh2, { type Client as SshClientType, type Server as SshServerType, type ServerChannel } from 'ssh2';
import { executeCliCommand } from './cliEngine.js';

const { Client: SshClient, Server: SshServer, utils: sshUtils } = ssh2;

export interface PinggyTunnelInfo {
  id: string;
  vpsId: string;
  hostname: string;
  status: 'starting' | 'running' | 'stopped' | 'error';
  tcpUrl: string | null;
  sshHost: string | null;
  sshPort: number | null;
  sshUsername: string;
  sshPassword: string;
  sshCommand: string | null;
  startedAt: string;
  lastError: string | null;
}

interface InternalPinggySession {
  id: string;
  vpsId: string;
  ownerId: string;
  hostname: string;
  region: string;
  osImage: string;
  workspaceRoot: string;
  fullShellAllowed: boolean;
  status: 'starting' | 'running' | 'stopped' | 'error';
  tcpUrl: string | null;
  sshHost: string | null;
  sshPort: number | null;
  sshUsername: string;
  sshPassword: string;
  startedAt: string;
  lastError: string | null;
  sshServer: SshServerType;
  pinggyClient: SshClientType;
  localPort: number;
}

const activePinggyTunnels = new Map<string, InternalPinggySession>();

const ANSI_REGEX = /\x1b\[[0-9;?]*[a-zA-Z]/g;
const PINGGY_TCP_REGEX = /tcp:\/\/([a-zA-Z0-9.-]+):(\d{2,5})/;

let cachedHostPrivateKey: string | null = null;
function getHostPrivateKey(): string {
  if (!cachedHostPrivateKey) {
    const pair = sshUtils.generateKeyPairSync('ed25519');
    cachedHostPrivateKey = pair.private;
  }
  return cachedHostPrivateKey;
}

function constantTimeMatch(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function toPublicInfo(s: InternalPinggySession): PinggyTunnelInfo {
  const sshCommand =
    s.sshHost && s.sshPort ? `ssh -p ${s.sshPort} ${s.sshUsername}@${s.sshHost}` : null;
  return {
    id: s.id,
    vpsId: s.vpsId,
    hostname: s.hostname,
    status: s.status,
    tcpUrl: s.tcpUrl,
    sshHost: s.sshHost,
    sshPort: s.sshPort,
    sshUsername: s.sshUsername,
    sshPassword: s.sshPassword,
    sshCommand,
    startedAt: s.startedAt,
    lastError: s.lastError,
  };
}

function attachSandboxInteractiveShell(
  stream: ServerChannel,
  session: InternalPinggySession,
) {
  let virtualCwd = '/';
  let lineBuffer = '';
  let running = false;

  const prompt = () => {
    stream.write(`\r\n\x1b[32msandbox@${session.hostname}\x1b[0m:\x1b[34m${virtualCwd}\x1b[0m$ `);
  };

  stream.write(
    `\r\nRackline Cloud SSH Tunnel (${session.hostname})\r\nMode: Confined Sandbox CLI (set ENABLE_FULL_SHELL=true for native bash)\r\nType 'help' for available commands or 'exit' to disconnect.\r\n`,
  );
  prompt();

  stream.on('data', async (chunk: Buffer) => {
    if (running) return;
    const text = chunk.toString('utf8');
    for (const ch of text) {
      if (ch === '\x03') {
        // Ctrl+C
        lineBuffer = '';
        stream.write('^C');
        prompt();
        continue;
      }
      if (ch === '\x04') {
        // Ctrl+D
        stream.write('\r\nlogout\r\n');
        stream.exit(0);
        stream.end();
        return;
      }
      if (ch === '\x7f' || ch === '\b') {
        if (lineBuffer.length > 0) {
          lineBuffer = lineBuffer.slice(0, -1);
          stream.write('\b \b');
        }
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        const cmd = lineBuffer.trim();
        lineBuffer = '';
        stream.write('\r\n');
        if (!cmd) {
          prompt();
          continue;
        }
        if (cmd === 'exit' || cmd === 'logout') {
          stream.write('Connection closed.\r\n');
          stream.exit(0);
          stream.end();
          return;
        }
        running = true;
        try {
          const res = await executeCliCommand(cmd, {
            workspaceRoot: session.workspaceRoot,
            virtualCwd,
            hostname: session.hostname,
            region: session.region,
            osImage: session.osImage,
            origin: 'ssh://pinggy',
          });
          virtualCwd = res.nextCwd;
          if (res.clear) {
            stream.write('\x1b[2J\x1b[H');
          } else if (res.output) {
            stream.write(res.output.replace(/\r?\n/g, '\r\n') + '\r\n');
          }
        } catch (err) {
          stream.write(`Error: ${err instanceof Error ? err.message : 'CLI error'}\r\n`);
        } finally {
          running = false;
          prompt();
        }
        continue;
      }
      if (ch >= ' ' && ch <= '~') {
        lineBuffer += ch;
        stream.write(ch);
      }
    }
  });
}

function createLocalSshServer(session: Omit<InternalPinggySession, 'sshServer' | 'pinggyClient' | 'localPort'>): SshServerType {
  const server = new SshServer({ hostKeys: [getHostPrivateKey()], keepaliveInterval: 20000 }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password') {
        const okUser = constantTimeMatch(ctx.username, session.sshUsername);
        const okPass = constantTimeMatch(ctx.password, session.sshPassword);
        if (okUser && okPass) {
          ctx.accept();
          return;
        }
      }
      ctx.reject(['password']);
    });

    client.on('ready', () => {
      client.on('session', (accept) => {
        const sshSession = accept();
        let cols = 80;
        let rows = 24;

        sshSession.on('pty', (acceptPty, _rejectPty, info) => {
          cols = info.cols || 80;
          rows = info.rows || 24;
          acceptPty?.();
        });

        sshSession.on('window-change', (acceptWin, _rejectWin, info) => {
          cols = info.cols || cols;
          rows = info.rows || rows;
          acceptWin?.();
        });

        sshSession.on('shell', (acceptShell) => {
          const stream = acceptShell();
          const fullState = activePinggyTunnels.get(session.id);
          if (!fullState || !session.fullShellAllowed) {
            attachSandboxInteractiveShell(stream, fullState || (session as InternalPinggySession));
            return;
          }

          const cleanEnv = {
            PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
            HOME: session.workspaceRoot,
            TERM: 'xterm-256color',
            LANG: 'C.UTF-8',
            COLUMNS: String(cols),
            LINES: String(rows),
          };
          const useScript = fs.existsSync('/usr/bin/script');
          const proc = useScript
            ? spawn('/usr/bin/script', ['-qfec', '/bin/bash -i', '/dev/null'], {
                cwd: session.workspaceRoot,
                shell: false,
                env: cleanEnv,
              })
            : spawn('/bin/bash', ['-i'], {
                cwd: session.workspaceRoot,
                shell: false,
                env: cleanEnv,
              });

          proc.stdout?.pipe(stream);
          proc.stderr?.pipe(stream.stderr);
          stream.pipe(proc.stdin!);

          proc.on('exit', (code) => {
            try {
              stream.exit(code ?? 0);
              stream.end();
            } catch {
              // ignore
            }
          });
          stream.on('close', () => {
            try {
              proc.kill('SIGTERM');
            } catch {
              // ignore
            }
          });
        });

        sshSession.on('exec', (acceptExec, _rejectExec, info) => {
          const stream = acceptExec();
          if (session.fullShellAllowed) {
            const proc = spawn('/bin/bash', ['-c', info.command], {
              cwd: session.workspaceRoot,
              shell: false,
              env: {
                PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
                HOME: session.workspaceRoot,
                TERM: 'xterm-256color',
                LANG: 'C.UTF-8',
              },
            });
            proc.stdout?.pipe(stream);
            proc.stderr?.pipe(stream.stderr);
            proc.on('exit', (code) => {
              stream.exit(code ?? 0);
              stream.end();
            });
          } else {
            executeCliCommand(info.command, {
              workspaceRoot: session.workspaceRoot,
              virtualCwd: '/',
              hostname: session.hostname,
              region: session.region,
              osImage: session.osImage,
              origin: 'ssh://pinggy',
            })
              .then((res) => {
                if (res.output) stream.write(res.output + '\n');
                stream.exit(res.exitCode);
                stream.end();
              })
              .catch((err) => {
                stream.stderr.write((err instanceof Error ? err.message : 'Error') + '\n');
                stream.exit(1);
                stream.end();
              });
          }
        });
      });
    });

    client.on('error', () => {
      // ignore client disconnect errors
    });
  });

  return server;
}

export function getPinggyStatus(vpsId: string, ownerId: string): PinggyTunnelInfo | null {
  for (const session of activePinggyTunnels.values()) {
    if (
      session.vpsId === vpsId &&
      session.ownerId === ownerId &&
      (session.status === 'running' || session.status === 'starting')
    ) {
      return toPublicInfo(session);
    }
  }
  return null;
}

export async function startPinggyTunnel(params: {
  id: string;
  vpsId: string;
  ownerId: string;
  hostname: string;
  region: string;
  osImage: string;
  workspaceRoot: string;
  fullShellAllowed: boolean;
  pinggyToken?: string;
}): Promise<PinggyTunnelInfo> {
  const existing = getPinggyStatus(params.vpsId, params.ownerId);
  if (existing && (existing.status === 'running' || existing.status === 'starting')) {
    return existing;
  }

  for (const [k, s] of activePinggyTunnels.entries()) {
    if (s.vpsId === params.vpsId && s.ownerId === params.ownerId && s.status !== 'running' && s.status !== 'starting') {
      activePinggyTunnels.delete(k);
    }
  }

  const sshUsername = 'rackline';
  const sshPassword = crypto.randomBytes(9).toString('base64url');

  const baseMeta = {
    id: params.id,
    vpsId: params.vpsId,
    ownerId: params.ownerId,
    hostname: params.hostname,
    region: params.region,
    osImage: params.osImage,
    workspaceRoot: params.workspaceRoot,
    fullShellAllowed: params.fullShellAllowed,
    status: 'starting' as const,
    tcpUrl: null,
    sshHost: null,
    sshPort: null,
    sshUsername,
    sshPassword,
    startedAt: new Date().toISOString(),
    lastError: null,
  };

  const sshServer = createLocalSshServer(baseMeta);

  const localPort = await new Promise<number>((resolve, reject) => {
    sshServer.once('error', reject);
    sshServer.listen(0, '127.0.0.1', () => {
      const addr = sshServer.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind local SSH server port.'));
        return;
      }
      resolve(addr.port);
    });
  });

  const pinggyClient = new SshClient();
  const session: InternalPinggySession = {
    ...baseMeta,
    sshServer,
    pinggyClient,
    localPort,
  };
  activePinggyTunnels.set(params.id, session);

  const cleanToken = params.pinggyToken?.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  const pinggyUser = cleanToken ? `${cleanToken}+tcp` : 'tcp';

  const cleanup = (errMsg?: string) => {
    session.status = errMsg ? 'error' : 'stopped';
    if (errMsg && !session.lastError) session.lastError = errMsg;
    try {
      pinggyClient.end();
    } catch {
      // ignore
    }
    try {
      sshServer.close();
    } catch {
      // ignore
    }
    if (session.status === 'stopped') {
      activePinggyTunnels.delete(params.id);
    }
  };

  pinggyClient.on('tcp connection', (_info, accept) => {
    const remoteStream = accept();
    const localSocket = net.connect(localPort, '127.0.0.1');
    remoteStream.pipe(localSocket);
    localSocket.pipe(remoteStream);
    localSocket.on('error', () => {
      try {
        remoteStream.end();
      } catch {
        // ignore
      }
    });
    remoteStream.on('error', () => {
      try {
        localSocket.destroy();
      } catch {
        // ignore
      }
    });
  });

  pinggyClient.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
    finish(prompts.map(() => ''));
  });

  pinggyClient.on('ready', () => {
    pinggyClient.forwardIn('', 0, (fwdErr) => {
      if (fwdErr) {
        cleanup(`Pinggy port forward failed: ${fwdErr.message}`);
        return;
      }
      pinggyClient.shell({ term: 'xterm-256color', cols: 120, rows: 30 }, (shellErr, stream) => {
        if (shellErr || !stream) {
          cleanup(`Pinggy shell failed: ${shellErr?.message || 'no stream'}`);
          return;
        }
        const handleData = (buf: Buffer) => {
          const clean = buf.toString('utf8').replace(ANSI_REGEX, '');
          const match = clean.match(PINGGY_TCP_REGEX);
          if (match && !session.sshHost) {
            session.tcpUrl = match[0];
            session.sshHost = match[1];
            session.sshPort = Number(match[2]);
            session.status = 'running';
          }
        };
        stream.on('data', handleData);
        stream.stderr?.on('data', handleData);
        stream.on('close', () => cleanup());
      });
    });
  });

  pinggyClient.on('error', (err) => {
    cleanup(`Pinggy connection error: ${err.message}`);
  });

  pinggyClient.on('close', () => {
    if (session.status === 'running') {
      cleanup();
    }
  });

  pinggyClient.connect({
    host: 'a.pinggy.io',
    port: 443,
    username: pinggyUser,
    password: '',
    tryKeyboard: true,
    keepaliveInterval: 20000,
    keepaliveCountMax: 3,
    readyTimeout: 12000,
    hostVerifier: () => true,
  });

  await new Promise<void>((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (
        (session.sshHost && session.sshPort) ||
        session.status === 'error' ||
        session.status === 'stopped' ||
        Date.now() - started > 12000
      ) {
        clearInterval(timer);
        resolve();
      }
    }, 150);
  });

  const result = toPublicInfo(session);
  if (session.status === 'error') {
    activePinggyTunnels.delete(params.id);
  }
  return result;
}

export function stopPinggyTunnel(id: string, ownerId: string): boolean {
  const session = activePinggyTunnels.get(id);
  if (!session || session.ownerId !== ownerId) return false;
  try {
    session.pinggyClient.end();
  } catch {
    // ignore
  }
  try {
    session.sshServer.close();
  } catch {
    // ignore
  }
  session.status = 'stopped';
  activePinggyTunnels.delete(id);
  return true;
}

export function stopAllPinggyTunnels(): void {
  for (const session of activePinggyTunnels.values()) {
    try {
      session.pinggyClient.end();
    } catch {
      // ignore
    }
    try {
      session.sshServer.close();
    } catch {
      // ignore
    }
  }
  activePinggyTunnels.clear();
}
