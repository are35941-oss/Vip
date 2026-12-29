import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MAX_OUTPUT_CHARS = 12000;
const MAX_READ_BYTES = 128 * 1024;
const EXEC_TIMEOUT_MS = 4500;

export interface CliContext {
  workspaceRoot: string;
  virtualCwd: string;
  hostname: string;
  region: string;
  osImage: string;
  origin: string;
  shareToken?: string;
  accessMode?: 'read-only' | 'read-write';
  viewerCount?: number;
}

export interface CliResult {
  output: string;
  exitCode: number;
  nextCwd: string;
  clear?: boolean;
}

export interface RuntimeInfo {
  platform: string;
  arch: string;
  release: string;
  hostname: string;
  cpuCount: number;
  totalMemGb: number;
  freeMemGb: number;
  uptimeSec: number;
  diskTotal: string;
  diskUsed: string;
  diskAvail: string;
  diskUsePct: string;
  nodeVersion: string;
  availableTools: string[];
  sshxInstalled: boolean;
  canLaunchNativeSshx: boolean;
  fullShellEnabled: boolean;
  pinggyReady: boolean;
  workspacesDir: string;
}

const SAFE_TOOL_BINARIES: Record<string, string> = {
  node: 'node',
  npm: 'npm',
  python3: 'python3',
  git: 'git',
  bash: 'bash',
  sh: 'sh',
  curl: 'curl',
  uname: 'uname',
  free: 'free',
  df: 'df',
  nproc: 'nproc',
  uptime: 'uptime',
  date: 'date',
  whoami: 'whoami',
  id: 'id',
};

const BLOCKED_GIT_FLAGS = new Set([
  '-c',
  '--config',
  '--config-env',
  '--exec-path',
  '--git-dir',
  '--work-tree',
  '--upload-pack',
  '--receive-pack',
  '--exec',
  '--template',
  '--output',
  '--no-index',
]);

const ALLOWED_GIT_SUBCOMMANDS = new Set([
  'init',
  'status',
  'add',
  'commit',
  'log',
  'branch',
  'diff',
  'show',
  'rev-parse',
  '--version',
  '-v',
]);

function truncateOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n... [output truncated at ${MAX_OUTPUT_CHARS} chars]`;
}

export function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_.-]/g, '-').replace(/\.+/g, '.').slice(0, 128);
}

export function ensureWorkspaceDir(workspaceRoot: string, hostname: string, region: string, osImage: string): void {
  fs.mkdirSync(workspaceRoot, { recursive: true });
  fs.mkdirSync(path.join(workspaceRoot, 'apps'), { recursive: true });
  const readmePath = path.join(workspaceRoot, 'README.md');
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      [
        `# ${hostname} — Live Sandbox Workspace`,
        '',
        `This directory is backed by real disk storage inside the app server.`,
        `- Logical node: ${hostname} (${region} · ${osImage})`,
        `- Files you create with touch, mkdir, echo > file, tee, or git persist here.`,
        `- Automated deployments write real compose & env manifests under ./apps/<appName>/.`,
        '',
        `Try running: ls -la, cat README.md, uname -a, free -h, df -h, git init, sshx`,
        '',
      ].join('\n'),
      'utf8',
    );
  }
}

export function resolveConfinedPath(workspaceRoot: string, currentVirtualCwd: string, target = '.'): string | null {
  if (target.includes('\0')) return null;
  const baseReal = fs.realpathSync(workspaceRoot);

  const normalizedVirtualBase = currentVirtualCwd === '/' ? '' : currentVirtualCwd.replace(/^\/+/, '');
  const relativeTarget = target === '~' ? '' : target.startsWith('/') ? target.replace(/^\/+/, '') : path.join(normalizedVirtualBase, target);

  const candidate = path.resolve(baseReal, relativeTarget);
  if (candidate !== baseReal && !candidate.startsWith(baseReal + path.sep)) {
    return null;
  }

  // If target or its nearest existing ancestor exists, verify realpath stays inside baseReal (blocks symlink escape).
  let checkPath = candidate;
  while (checkPath !== baseReal) {
    if (fs.existsSync(checkPath)) {
      const real = fs.realpathSync(checkPath);
      if (real !== baseReal && !real.startsWith(baseReal + path.sep)) {
        return null;
      }
      break;
    }
    const parent = path.dirname(checkPath);
    if (parent === checkPath) return null;
    checkPath = parent;
  }

  return candidate;
}

function toVirtualPath(workspaceRoot: string, absolutePath: string): string {
  const baseReal = fs.realpathSync(workspaceRoot);
  const rel = path.relative(baseReal, absolutePath);
  if (!rel || rel === '') return '/';
  return '/' + rel.split(path.sep).join('/');
}

function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && quote === null) {
      quote = ch;
      continue;
    }
    if (ch === quote) {
      quote = null;
      continue;
    }
    if (/\s/.test(ch) && quote === null) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function splitPipes(raw: string): string[] {
  const segments: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      current += ch;
      continue;
    }
    if ((ch === '"' || ch === "'") && quote === null) {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === quote) {
      quote = null;
      current += ch;
      continue;
    }
    if (ch === '|' && quote === null) {
      segments.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) segments.push(current.trim());
  return segments;
}

function extractRedirect(segment: string): { cmdPart: string; redirectPath: string | null; append: boolean } {
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (escaping) {
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && quote === null) {
      quote = ch;
      continue;
    }
    if (ch === quote) {
      quote = null;
      continue;
    }
    if (ch === '>' && quote === null) {
      const append = segment[i + 1] === '>';
      const cmdPart = segment.slice(0, i).trim();
      const targetPart = segment.slice(i + (append ? 2 : 1)).trim();
      const targetTokens = tokenizeCommand(targetPart);
      return {
        cmdPart,
        redirectPath: targetTokens[0] || null,
        append,
      };
    }
  }
  return { cmdPart: segment, redirectPath: null, append: false };
}

async function runHostBin(bin: string, args: string[], cwd?: string): Promise<{ output: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      cwd,
      shell: false,
      timeout: EXEC_TIMEOUT_MS,
      maxBuffer: 256 * 1024,
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: cwd || '/tmp',
        LANG: 'C.UTF-8',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Rackline User',
        GIT_AUTHOR_EMAIL: 'user@localhost',
        GIT_COMMITTER_NAME: 'Rackline User',
        GIT_COMMITTER_EMAIL: 'user@localhost',
      },
    });
    const combined = `${stdout}${stderr}`.trimEnd();
    return { output: truncateOutput(combined), exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    const combined = `${e.stdout || ''}${e.stderr || ''}`.trimEnd() || e.message || 'Command failed';
    const exitCode = typeof e.code === 'number' ? Math.max(1, Math.min(255, e.code)) : 1;
    return { output: truncateOutput(combined), exitCode };
  }
}

export async function getHostRuntimeInfo(options?: {
  sshxInstalled?: boolean;
  canLaunchNativeSshx?: boolean;
  fullShellEnabled?: boolean;
  pinggyReady?: boolean;
  workspacesDir?: string;
}): Promise<RuntimeInfo> {
  const availableTools: string[] = [];
  for (const name of ['bash', 'sh', 'node', 'npm', 'python3', 'git', 'curl', 'sshx']) {
    const res = await runHostBin('which', [name]);
    if (res.exitCode === 0 && res.output.trim()) {
      availableTools.push(name);
    }
  }

  let diskTotal = '—';
  let diskUsed = '—';
  let diskAvail = '—';
  let diskUsePct = '—';
  const dfRes = await runHostBin('df', ['-h', '/']);
  if (dfRes.exitCode === 0) {
    const lines = dfRes.output.split('\n');
    if (lines[1]) {
      const cols = lines[1].trim().split(/\s+/);
      diskTotal = cols[1] || '—';
      diskUsed = cols[2] || '—';
      diskAvail = cols[3] || '—';
      diskUsePct = cols[4] || '—';
    }
  }

  return {
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    hostname: os.hostname(),
    cpuCount: os.cpus().length,
    totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
    freeMemGb: Number((os.freemem() / 1024 ** 3).toFixed(2)),
    uptimeSec: Math.floor(os.uptime()),
    diskTotal,
    diskUsed,
    diskAvail,
    diskUsePct,
    nodeVersion: process.version,
    availableTools,
    sshxInstalled: options?.sshxInstalled ?? availableTools.includes('sshx'),
    canLaunchNativeSshx: options?.canLaunchNativeSshx ?? false,
    fullShellEnabled: options?.fullShellEnabled ?? false,
    pinggyReady: options?.pinggyReady ?? true,
    workspacesDir: options?.workspacesDir ?? './workspaces',
  };
}

export async function runFullBashCommand(
  rawCommand: string,
  workspaceRoot: string,
  virtualCwd: string,
): Promise<CliResult> {
  const trimmed = rawCommand.trim();
  if (!trimmed) return { output: '', exitCode: 0, nextCwd: virtualCwd };
  if (trimmed === 'clear') return { output: '', exitCode: 0, nextCwd: virtualCwd, clear: true };

  const cwdAbs = resolveConfinedPath(workspaceRoot, virtualCwd, '.') || workspaceRoot;
  const marker = '__RL_CWD_MARKER__';
  const wrapped = `${trimmed}\n__rc=$?\nprintf "\\n${marker}:%s\\n" "$PWD"\nexit $__rc`;

  try {
    const { stdout, stderr } = await execFileAsync('/bin/bash', ['-c', wrapped], {
      cwd: cwdAbs,
      shell: false,
      timeout: 15000,
      maxBuffer: 512 * 1024,
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: workspaceRoot,
        TERM: 'xterm-256color',
        LANG: 'C.UTF-8',
      },
    });
    const combined = `${stdout}${stderr}`;
    const idx = combined.lastIndexOf(`\n${marker}:`);
    let nextCwd = virtualCwd;
    let out = combined;
    if (idx !== -1) {
      out = combined.slice(0, idx);
      const rawPwd = combined.slice(idx + marker.length + 2).trim().split('\n')[0];
      const baseReal = fs.realpathSync(workspaceRoot);
      if (rawPwd === baseReal || rawPwd.startsWith(baseReal + path.sep)) {
        nextCwd = toVirtualPath(workspaceRoot, rawPwd);
      }
    }
    return { output: truncateOutput(out.trimEnd()), exitCode: 0, nextCwd };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    const combined = `${e.stdout || ''}${e.stderr || ''}`;
    const idx = combined.lastIndexOf(`\n${marker}:`);
    const cleanOut = idx !== -1 ? combined.slice(0, idx) : combined;
    return {
      output: truncateOutput(cleanOut.trimEnd() || e.message || 'Command failed'),
      exitCode: typeof e.code === 'number' ? Math.max(1, Math.min(255, e.code)) : 1,
      nextCwd: virtualCwd,
    };
  }
}

function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '::1' || lower === '0.0.0.0' || lower.endsWith('.local')) {
    return true;
  }
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export async function gitCloneIntoAppDir(
  repoUrl: string,
  branch: string,
  targetDir: string,
): Promise<{ cloned: boolean; message: string }> {
  let parsed: URL;
  try {
    parsed = new URL(repoUrl);
  } catch {
    return { cloned: false, message: 'Skipped clone: invalid repository URL.' };
  }
  if (parsed.protocol !== 'https:' || isBlockedHost(parsed.hostname)) {
    return { cloned: false, message: 'Skipped clone: only public https:// repositories are permitted.' };
  }
  const safeBranch = branch.replace(/[^a-zA-Z0-9._/\-]/g, '').slice(0, 80) || 'main';
  const repoDir = path.join(targetDir, 'repo');
  if (fs.existsSync(repoDir)) {
    const pull = await runHostBin('git', ['pull', '--ff-only'], repoDir);
    return { cloned: pull.exitCode === 0, message: pull.output || 'Repository already present.' };
  }
  const res = await runHostBin('git', ['clone', '--depth', '1', '--branch', safeBranch, '--', parsed.toString(), repoDir]);
  return {
    cloned: res.exitCode === 0,
    message: res.output || (res.exitCode === 0 ? 'Cloned repository.' : 'Git clone failed.'),
  };
}

function formatLsEntries(dirPath: string, showAll: boolean, longFormat: boolean): string {
  const names = fs.readdirSync(dirPath).filter((name) => showAll || !name.startsWith('.')).sort();
  if (!longFormat) {
    return names
      .map((name) => {
        const st = fs.lstatSync(path.join(dirPath, name));
        return st.isDirectory() ? `${name}/` : name;
      })
      .join('  ');
  }
  const lines = [`total ${names.length}`];
  for (const name of names) {
    const st = fs.lstatSync(path.join(dirPath, name));
    const kind = st.isDirectory() ? 'd' : '-';
    const mode = (st.mode & 0o777).toString(8).padStart(3, '0');
    const size = String(st.size).padStart(7);
    const mtime = st.mtime.toISOString().replace('T', ' ').slice(0, 16);
    const display = st.isDirectory() ? `${name}/` : name;
    lines.push(`${kind}${mode}  1 sandbox sandbox ${size} ${mtime} ${display}`);
  }
  return lines.join('\n');
}

function buildTree(dirPath: string, prefix = '', depth = 0): string[] {
  if (depth > 3) return [];
  const entries = fs.readdirSync(dirPath).filter((n) => n !== '.git' && n !== 'node_modules').sort();
  const lines: string[] = [];
  entries.forEach((name, idx) => {
    const full = path.join(dirPath, name);
    const isLast = idx === entries.length - 1;
    const connector = isLast ? '└── ' : '├── ';
    const st = fs.lstatSync(full);
    lines.push(`${prefix}${connector}${st.isDirectory() ? `${name}/` : name}`);
    if (st.isDirectory()) {
      lines.push(...buildTree(full, `${prefix}${isLast ? '    ' : '│   '}`, depth + 1));
    }
  });
  return lines;
}

function findFiles(baseReal: string, startDir: string, nameFilter?: string, maxResults = 80): string[] {
  const out: string[] = [];
  const stack: string[] = [startDir];
  while (stack.length > 0 && out.length < maxResults) {
    const current = stack.pop()!;
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(current).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry === '.git') continue;
      const full = path.join(current, entry);
      const rel = './' + path.relative(baseReal, full).split(path.sep).join('/');
      if (!nameFilter || entry.includes(nameFilter)) {
        out.push(rel);
        if (out.length >= maxResults) break;
      }
      try {
        if (fs.lstatSync(full).isDirectory()) {
          stack.push(full);
        }
      } catch {
        // ignore unreadable
      }
    }
  }
  return out;
}

function applyPipeFilter(cmdSegment: string, inputText: string): { output: string; exitCode: number } {
  const tokens = tokenizeCommand(cmdSegment);
  const cmd = tokens[0];
  const args = tokens.slice(1);
  const lines = inputText.length ? inputText.split('\n') : [];

  switch (cmd) {
    case 'grep': {
      const ignoreCase = args.includes('-i');
      const pattern = args.find((a) => !a.startsWith('-'));
      if (!pattern) return { output: 'grep: missing pattern', exitCode: 2 };
      const needle = ignoreCase ? pattern.toLowerCase() : pattern;
      const matched = lines.filter((line) =>
        (ignoreCase ? line.toLowerCase() : line).includes(needle),
      );
      return { output: matched.join('\n'), exitCode: matched.length ? 0 : 1 };
    }
    case 'head': {
      const nIdx = args.indexOf('-n');
      const count = nIdx !== -1 ? Math.max(1, Math.min(200, Number(args[nIdx + 1]) || 10)) : 10;
      return { output: lines.slice(0, count).join('\n'), exitCode: 0 };
    }
    case 'tail': {
      const nIdx = args.indexOf('-n');
      const count = nIdx !== -1 ? Math.max(1, Math.min(200, Number(args[nIdx + 1]) || 10)) : 10;
      return { output: lines.slice(-count).join('\n'), exitCode: 0 };
    }
    case 'wc': {
      if (args.includes('-l')) return { output: String(lines.length), exitCode: 0 };
      if (args.includes('-w')) {
        const words = inputText.trim() ? inputText.trim().split(/\s+/).length : 0;
        return { output: String(words), exitCode: 0 };
      }
      if (args.includes('-c')) return { output: String(Buffer.byteLength(inputText, 'utf8')), exitCode: 0 };
      const words = inputText.trim() ? inputText.trim().split(/\s+/).length : 0;
      return { output: `${lines.length} ${words} ${Buffer.byteLength(inputText, 'utf8')}`, exitCode: 0 };
    }
    case 'sort':
      return { output: [...lines].sort().join('\n'), exitCode: 0 };
    case 'uniq':
      return { output: lines.filter((l, i) => i === 0 || l !== lines[i - 1]).join('\n'), exitCode: 0 };
    default:
      return { output: `Pipe stage '${cmd}' is not supported. Supported: grep, head, tail, wc, sort, uniq.`, exitCode: 127 };
  }
}

async function executePrimaryCommand(
  cmdPart: string,
  ctx: CliContext,
): Promise<{ output: string; exitCode: number; nextCwd: string; clear?: boolean }> {
  const tokens = tokenizeCommand(cmdPart);
  if (tokens.length === 0) {
    return { output: '', exitCode: 0, nextCwd: ctx.virtualCwd };
  }
  const cmd = tokens[0];
  const args = tokens.slice(1);
  const cwdAbs = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, '.') || ctx.workspaceRoot;

  if (cmd === 'clear') {
    return { output: '', exitCode: 0, nextCwd: ctx.virtualCwd, clear: true };
  }

  if (cmd === 'help') {
    return {
      exitCode: 0,
      nextCwd: ctx.virtualCwd,
      output: [
        'Rackline Real Sandbox CLI — Available Commands:',
        '  Files     ls [-la] [dir], tree, cd <dir>, pwd, cat <file>, head [-n N] <file>,',
        '            tail [-n N] <file>, wc [-l|-w|-c] <file>, stat <path>, find [dir] [name],',
        '            grep [-i] <text> <file>, mkdir [-p] <dir>, touch <file>, cp, mv, rm [-r],',
        '            echo <text> [> file | >> file], tee [-a] <file>',
        '  System    uname -a, nproc, free -h, df -h, uptime, date, whoami, id, hostname, env',
        '  Runtimes  node -v, npm -v, python3 --version, git <init|status|add|commit|log|branch|diff|--version>, which <tool>',
        '  Pipes     cmd | grep <text> | head -n N | tail -n N | wc -l | sort | uniq',
        '  Relay     sshx [--status|--share], rackline <info|apps|help>, clear',
      ].join('\n'),
    };
  }

  if (cmd === 'pwd') {
    return { output: ctx.virtualCwd, exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'echo') {
    return { output: args.join(' '), exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'env') {
    return {
      exitCode: 0,
      nextCwd: ctx.virtualCwd,
      output: [
        `USER=sandbox`,
        `HOME=/`,
        `PWD=${ctx.virtualCwd}`,
        `HOSTNAME=${ctx.hostname}`,
        `REGION=${ctx.region}`,
        `OS_PROFILE=${ctx.osImage}`,
        `NODE_VERSION=${process.version}`,
        `SSHX_MODE=${ctx.accessMode || 'read-write'}`,
      ].join('\n'),
    };
  }

  if (cmd === 'hostname') {
    return { output: `${ctx.hostname} (container: ${os.hostname()})`, exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'sshx') {
    if (!ctx.shareToken) {
      return { output: 'No active sshx relay session. Launch a session using the toolbar above.', exitCode: 1, nextCwd: ctx.virtualCwd };
    }
    const shareUrl = `${ctx.origin}/?sshx=${ctx.shareToken}`;
    return {
      exitCode: 0,
      nextCwd: ctx.virtualCwd,
      output: [
        'sshx live relay: active',
        `Session token: ${ctx.shareToken}`,
        `Share URL:     ${shareUrl}`,
        `Access mode:   ${ctx.accessMode || 'read-write'}`,
        `Viewers:       ${ctx.viewerCount ?? 1} connected tab(s)`,
        `Workspace:     real server directory (confined sandbox)`,
      ].join('\n'),
    };
  }

  if (cmd === 'rackline') {
    const sub = args[0] || 'info';
    if (sub === 'apps') {
      const appsDir = resolveConfinedPath(ctx.workspaceRoot, '/', 'apps');
      if (!appsDir || !fs.existsSync(appsDir)) {
        return { output: 'No deployed apps synced yet.', exitCode: 0, nextCwd: ctx.virtualCwd };
      }
      const list = fs.readdirSync(appsDir).filter((n) => fs.lstatSync(path.join(appsDir, n)).isDirectory());
      return {
        output: list.length ? list.map((name) => `apps/${name}/`).join('\n') : 'No deployed apps synced yet.',
        exitCode: 0,
        nextCwd: ctx.virtualCwd,
      };
    }
    const info = await getHostRuntimeInfo();
    return {
      exitCode: 0,
      nextCwd: ctx.virtualCwd,
      output: [
        `Node profile:   ${ctx.hostname} (${ctx.region} · ${ctx.osImage})`,
        `Logical plan:   64 GB RAM · 32 vCore · 500 GB NVMe target`,
        `Actual runtime: Linux ${info.release} (${info.arch})`,
        `Real CPU/RAM:   ${info.cpuCount} core(s) · ${(info.totalMemGb - info.freeMemGb).toFixed(2)} / ${info.totalMemGb} GiB used`,
        `Real Disk (/):  ${info.diskUsed} / ${info.diskTotal} (${info.diskUsePct} used)`,
        `Tools present:  ${info.availableTools.join(', ')}`,
      ].join('\n'),
    };
  }

  // Real filesystem commands confined to workspaceRoot
  if (cmd === 'cd') {
    const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, args[0] || '/');
    if (!resolved) return { output: `cd: permission denied or path escapes workspace`, exitCode: 1, nextCwd: ctx.virtualCwd };
    if (!fs.existsSync(resolved)) return { output: `cd: ${args[0]}: No such file or directory`, exitCode: 1, nextCwd: ctx.virtualCwd };
    if (!fs.lstatSync(resolved).isDirectory()) return { output: `cd: ${args[0]}: Not a directory`, exitCode: 1, nextCwd: ctx.virtualCwd };
    return { output: '', exitCode: 0, nextCwd: toVirtualPath(ctx.workspaceRoot, resolved) };
  }

  if (cmd === 'ls') {
    const flags = args.filter((a) => a.startsWith('-')).join('');
    const showAll = flags.includes('a');
    const longFormat = flags.includes('l');
    const targetArg = args.find((a) => !a.startsWith('-')) || '.';
    const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, targetArg);
    if (!resolved) return { output: `ls: access denied outside workspace`, exitCode: 2, nextCwd: ctx.virtualCwd };
    if (!fs.existsSync(resolved)) return { output: `ls: cannot access '${targetArg}': No such file or directory`, exitCode: 2, nextCwd: ctx.virtualCwd };
    const st = fs.lstatSync(resolved);
    if (!st.isDirectory()) return { output: targetArg, exitCode: 0, nextCwd: ctx.virtualCwd };
    return { output: formatLsEntries(resolved, showAll, longFormat), exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'tree') {
    const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, args[0] || '.');
    if (!resolved || !fs.existsSync(resolved)) return { output: `tree: directory not found`, exitCode: 1, nextCwd: ctx.virtualCwd };
    const treeLines = [args[0] || '.', ...buildTree(resolved)];
    return { output: truncateOutput(treeLines.join('\n')), exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'find') {
    const startArg = args[0] && !args[0].startsWith('-') ? args[0] : '.';
    const nameIdx = args.indexOf('-name');
    const nameFilter = nameIdx !== -1 ? args[nameIdx + 1]?.replace(/\*/g, '') : undefined;
    const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, startArg);
    if (!resolved || !fs.existsSync(resolved)) return { output: `find: '${startArg}': No such file or directory`, exitCode: 1, nextCwd: ctx.virtualCwd };
    const results = findFiles(fs.realpathSync(ctx.workspaceRoot), resolved, nameFilter);
    return { output: results.join('\n'), exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'cat' || cmd === 'head' || cmd === 'tail' || cmd === 'wc' || cmd === 'stat') {
    const nIdx = args.indexOf('-n');
    const count = nIdx !== -1 ? Math.max(1, Math.min(200, Number(args[nIdx + 1]) || 10)) : 10;
    const fileArg = args.filter((a, i) => !a.startsWith('-') && !(nIdx !== -1 && i === nIdx + 1))[0];
    if (!fileArg) return { output: `${cmd}: missing file operand`, exitCode: 1, nextCwd: ctx.virtualCwd };
    const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, fileArg);
    if (!resolved || !fs.existsSync(resolved)) return { output: `${cmd}: ${fileArg}: No such file or directory`, exitCode: 1, nextCwd: ctx.virtualCwd };
    const st = fs.lstatSync(resolved);
    if (cmd === 'stat') {
      return {
        exitCode: 0,
        nextCwd: ctx.virtualCwd,
        output: `  File: ${fileArg}\n  Type: ${st.isDirectory() ? 'directory' : 'regular file'}\n  Size: ${st.size} bytes\nModify: ${st.mtime.toISOString()}`,
      };
    }
    if (st.isDirectory()) return { output: `${cmd}: ${fileArg}: Is a directory`, exitCode: 1, nextCwd: ctx.virtualCwd };
    const rawBuf = fs.readFileSync(resolved);
    const content = rawBuf.subarray(0, MAX_READ_BYTES).toString('utf8');
    if (cmd === 'cat') return { output: truncateOutput(content.trimEnd()), exitCode: 0, nextCwd: ctx.virtualCwd };
    if (cmd === 'head') return { output: truncateOutput(content.split('\n').slice(0, count).join('\n')), exitCode: 0, nextCwd: ctx.virtualCwd };
    if (cmd === 'tail') return { output: truncateOutput(content.split('\n').slice(-count).join('\n')), exitCode: 0, nextCwd: ctx.virtualCwd };
    const linesCount = content ? content.split('\n').length : 0;
    const wordsCount = content.trim() ? content.trim().split(/\s+/).length : 0;
    if (args.includes('-l')) return { output: `${linesCount} ${fileArg}`, exitCode: 0, nextCwd: ctx.virtualCwd };
    if (args.includes('-w')) return { output: `${wordsCount} ${fileArg}`, exitCode: 0, nextCwd: ctx.virtualCwd };
    if (args.includes('-c')) return { output: `${st.size} ${fileArg}`, exitCode: 0, nextCwd: ctx.virtualCwd };
    return { output: `${linesCount} ${wordsCount} ${st.size} ${fileArg}`, exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'grep') {
    const ignoreCase = args.includes('-i');
    const positional = args.filter((a) => !a.startsWith('-'));
    const [pattern, fileArg] = positional;
    if (!pattern || !fileArg) return { output: 'usage: grep [-i] <pattern> <file>', exitCode: 2, nextCwd: ctx.virtualCwd };
    const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, fileArg);
    if (!resolved || !fs.existsSync(resolved) || fs.lstatSync(resolved).isDirectory()) {
      return { output: `grep: ${fileArg}: No such file`, exitCode: 2, nextCwd: ctx.virtualCwd };
    }
    const content = fs.readFileSync(resolved, 'utf8').slice(0, MAX_READ_BYTES);
    const needle = ignoreCase ? pattern.toLowerCase() : pattern;
    const matches = content
      .split('\n')
      .map((line, idx) => ({ line, num: idx + 1 }))
      .filter((item) => (ignoreCase ? item.line.toLowerCase() : item.line).includes(needle))
      .map((item) => `${item.num}: ${item.line}`);
    return { output: truncateOutput(matches.join('\n')), exitCode: matches.length ? 0 : 1, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'mkdir') {
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) return { output: 'mkdir: missing operand', exitCode: 1, nextCwd: ctx.virtualCwd };
    for (const target of targets) {
      const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, target);
      if (!resolved) return { output: `mkdir: access denied outside workspace`, exitCode: 1, nextCwd: ctx.virtualCwd };
      fs.mkdirSync(resolved, { recursive: true });
    }
    return { output: '', exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'touch') {
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) return { output: 'touch: missing file operand', exitCode: 1, nextCwd: ctx.virtualCwd };
    for (const target of targets) {
      const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, target);
      if (!resolved) return { output: `touch: access denied outside workspace`, exitCode: 1, nextCwd: ctx.virtualCwd };
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      if (!fs.existsSync(resolved)) {
        fs.writeFileSync(resolved, '', 'utf8');
      } else {
        const now = new Date();
        fs.utimesSync(resolved, now, now);
      }
    }
    return { output: '', exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'cp' || cmd === 'mv') {
    const [srcArg, dstArg] = args.filter((a) => !a.startsWith('-'));
    if (!srcArg || !dstArg) return { output: `usage: ${cmd} <source> <dest>`, exitCode: 1, nextCwd: ctx.virtualCwd };
    const src = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, srcArg);
    const dst = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, dstArg);
    if (!src || !dst) return { output: `${cmd}: access denied outside workspace`, exitCode: 1, nextCwd: ctx.virtualCwd };
    if (!fs.existsSync(src)) return { output: `${cmd}: '${srcArg}': No such file or directory`, exitCode: 1, nextCwd: ctx.virtualCwd };
    if (cmd === 'cp') {
      fs.cpSync(src, dst, { recursive: true });
    } else {
      fs.renameSync(src, dst);
    }
    return { output: '', exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'rm') {
    const flags = args.filter((a) => a.startsWith('-')).join('');
    const recursive = flags.includes('r') || flags.includes('R');
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) return { output: 'rm: missing operand', exitCode: 1, nextCwd: ctx.virtualCwd };
    const baseReal = fs.realpathSync(ctx.workspaceRoot);
    for (const target of targets) {
      const resolved = resolveConfinedPath(ctx.workspaceRoot, ctx.virtualCwd, target);
      if (!resolved || resolved === baseReal) {
        return { output: `rm: refusing to remove workspace root or external path`, exitCode: 1, nextCwd: ctx.virtualCwd };
      }
      if (!fs.existsSync(resolved)) {
        if (!flags.includes('f')) return { output: `rm: cannot remove '${target}': No such file or directory`, exitCode: 1, nextCwd: ctx.virtualCwd };
        continue;
      }
      const st = fs.lstatSync(resolved);
      if (st.isDirectory() && !recursive) {
        return { output: `rm: cannot remove '${target}': Is a directory (use -r)`, exitCode: 1, nextCwd: ctx.virtualCwd };
      }
      fs.rmSync(resolved, { recursive, force: flags.includes('f') });
    }
    return { output: '', exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'which') {
    const target = args[0];
    if (!target || !Object.prototype.hasOwnProperty.call(SAFE_TOOL_BINARIES, target)) {
      return { output: target ? `${target} not found in allowlist` : 'which: missing operand', exitCode: 1, nextCwd: ctx.virtualCwd };
    }
    const res = await runHostBin('which', [SAFE_TOOL_BINARIES[target]]);
    return { ...res, nextCwd: ctx.virtualCwd };
  }

  if (cmd === 'git') {
    const sub = args[0];
    if (!sub || !ALLOWED_GIT_SUBCOMMANDS.has(sub)) {
      return {
        output: `git: supported subcommands are: ${Array.from(ALLOWED_GIT_SUBCOMMANDS).join(', ')}`,
        exitCode: 1,
        nextCwd: ctx.virtualCwd,
      };
    }
    for (const a of args) {
      const flagName = a.split('=')[0];
      if (BLOCKED_GIT_FLAGS.has(flagName)) {
        return { output: `git: flag '${flagName}' is restricted in sandbox`, exitCode: 1, nextCwd: ctx.virtualCwd };
      }
    }
    const res = await runHostBin('git', args, cwdAbs);
    return { ...res, nextCwd: ctx.virtualCwd };
  }

  // Real runtime version checks & safe system diagnostics
  if (cmd === 'node' || cmd === 'npm' || cmd === 'python3') {
    const flag = args[0];
    if (flag === '-v' || flag === '--version' || flag === '-V') {
      const res = await runHostBin(cmd, [flag], cwdAbs);
      return { ...res, nextCwd: ctx.virtualCwd };
    }
    return {
      output: `${cmd}: interactive execution is restricted to version checks ('${cmd} --version') in this sandbox.`,
      exitCode: 1,
      nextCwd: ctx.virtualCwd,
    };
  }

  const realDiagAllowlist: Record<string, string[]> = {
    uname: args.length ? args.filter((a) => /^-[asnrvmpio]+$/.test(a)) : ['-a'],
    nproc: [],
    free: ['-h'],
    df: ['-h', '/'],
    uptime: [],
    date: [],
    whoami: [],
    id: [],
  };

  if (Object.prototype.hasOwnProperty.call(realDiagAllowlist, cmd)) {
    const res = await runHostBin(cmd, realDiagAllowlist[cmd], cwdAbs);
    return { ...res, nextCwd: ctx.virtualCwd };
  }

  return {
    output: `bash: ${cmd}: command not available in sandbox (run 'help' to see real commands)`,
    exitCode: 127,
    nextCwd: ctx.virtualCwd,
  };
}

export async function executeCliCommand(rawCommand: string, ctx: CliContext): Promise<CliResult> {
  const trimmed = rawCommand.trim();
  if (!trimmed) {
    return { output: '', exitCode: 0, nextCwd: ctx.virtualCwd };
  }

  ensureWorkspaceDir(ctx.workspaceRoot, ctx.hostname, ctx.region, ctx.osImage);

  const pipeSegments = splitPipes(trimmed);
  const firstSegment = extractRedirect(pipeSegments[0]);
  const primary = await executePrimaryCommand(firstSegment.cmdPart, ctx);

  if (primary.clear) {
    return primary;
  }

  let currentOutput = primary.output;
  let exitCode = primary.exitCode;
  let finalRedirectPath = firstSegment.redirectPath;
  let finalAppend = firstSegment.append;

  for (let i = 1; i < pipeSegments.length; i += 1) {
    const stage = extractRedirect(pipeSegments[i]);
    if (stage.cmdPart.startsWith('tee')) {
      const teeTokens = tokenizeCommand(stage.cmdPart);
      const appendMode = teeTokens.includes('-a');
      const teeTarget = teeTokens.slice(1).find((t) => !t.startsWith('-'));
      if (teeTarget) {
        const resolved = resolveConfinedPath(ctx.workspaceRoot, primary.nextCwd, teeTarget);
        if (!resolved) {
          return { output: `tee: access denied outside workspace`, exitCode: 1, nextCwd: primary.nextCwd };
        }
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        if (appendMode) fs.appendFileSync(resolved, currentOutput + '\n', 'utf8');
        else fs.writeFileSync(resolved, currentOutput + '\n', 'utf8');
      }
      if (stage.redirectPath) {
        finalRedirectPath = stage.redirectPath;
        finalAppend = stage.append;
      }
      continue;
    }
    const filtered = applyPipeFilter(stage.cmdPart, currentOutput);
    currentOutput = filtered.output;
    exitCode = filtered.exitCode;
    if (stage.redirectPath) {
      finalRedirectPath = stage.redirectPath;
      finalAppend = stage.append;
    }
  }

  if (finalRedirectPath) {
    const resolved = resolveConfinedPath(ctx.workspaceRoot, primary.nextCwd, finalRedirectPath);
    if (!resolved) {
      return { output: `redirect: access denied outside workspace`, exitCode: 1, nextCwd: primary.nextCwd };
    }
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const dataToWrite = currentOutput.length ? `${currentOutput}\n` : '';
    if (finalAppend) fs.appendFileSync(resolved, dataToWrite, 'utf8');
    else fs.writeFileSync(resolved, dataToWrite, 'utf8');
    return { output: '', exitCode: 0, nextCwd: primary.nextCwd };
  }

  return {
    output: truncateOutput(currentOutput),
    exitCode,
    nextCwd: primary.nextCwd,
  };
}

export function writeDeploymentManifests(
  workspaceRoot: string,
  vps: { hostname: string; region: string; osImage: string },
  dep: {
    appName: string;
    repoUrl: string;
    branch: string;
    stack: string;
    domain: string;
    port: number;
    envKeys: string[];
    commitSha: string;
  },
): { appDirRel: string; filesWritten: string[] } {
  ensureWorkspaceDir(workspaceRoot, vps.hostname, vps.region, vps.osImage);
  const safeAppName = sanitizeSegment(dep.appName);
  const appDir = resolveConfinedPath(workspaceRoot, '/', path.join('apps', safeAppName));
  if (!appDir) {
    throw new Error('Invalid application directory path.');
  }
  fs.mkdirSync(appDir, { recursive: true });

  const compose = [
    'services:',
    `  ${safeAppName}:`,
    `    image: rackline/${safeAppName}:${dep.commitSha.slice(0, 7)}`,
    '    restart: unless-stopped',
    '    ports:',
    `      - "${dep.port}:${dep.port}"`,
    '    env_file:',
    '      - .env.example',
    '',
  ].join('\n');

  const envExample = dep.envKeys.length
    ? dep.envKeys.map((k) => `${sanitizeSegment(k)}=`).join('\n') + '\n'
    : `PORT=${dep.port}\nNODE_ENV=production\n`;

  const deployInfo = [
    `app=${safeAppName}`,
    `stack=${dep.stack}`,
    `repo=${dep.repoUrl}`,
    `branch=${dep.branch}`,
    `domain=${dep.domain}`,
    `port=${dep.port}`,
    `commit=${dep.commitSha}`,
    `synced_at=${new Date().toISOString()}`,
    '',
  ].join('\n');

  fs.writeFileSync(path.join(appDir, 'docker-compose.yml'), compose, 'utf8');
  fs.writeFileSync(path.join(appDir, '.env.example'), envExample, 'utf8');
  fs.writeFileSync(path.join(appDir, 'DEPLOY_INFO'), deployInfo, 'utf8');

  return {
    appDirRel: `/apps/${safeAppName}`,
    filesWritten: ['docker-compose.yml', '.env.example', 'DEPLOY_INFO'],
  };
}
