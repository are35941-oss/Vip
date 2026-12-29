import { auth } from './firebase';

export interface HostRuntimeInfo {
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

export interface NativeSshxSession {
  id: string;
  vpsId: string;
  url: string | null;
  status: 'starting' | 'running' | 'stopped' | 'error';
  startedAt: string;
  lastError: string | null;
}

export interface PinggyTunnelSession {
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

export interface CliExecResponse {
  output: string;
  exitCode: number;
  nextCwd: string;
  clear?: boolean;
}

export interface RelayEntry {
  id: string;
  cwd: string;
  command: string;
  output: string;
  exitCode: number;
  actor: string;
  ts: string;
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in required to run backend commands.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function fetchHostRuntimeInfo(): Promise<HostRuntimeInfo> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/runtime/info', { headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Failed to read runtime info.');
  }
  return (await res.json()) as HostRuntimeInfo;
}

export async function execRemoteCli(payload: {
  vpsId: string;
  hostname: string;
  region: string;
  osImage: string;
  command: string;
  cwd: string;
  shareToken?: string;
  accessMode?: 'read-only' | 'read-write';
}): Promise<CliExecResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cli/exec', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as CliExecResponse & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `Command failed (HTTP ${res.status})`);
  }
  return body;
}

export async function syncDeploymentToWorkspace(payload: {
  vpsId: string;
  vpsHostname: string;
  region: string;
  osImage: string;
  appName: string;
  repoUrl: string;
  branch: string;
  stack: string;
  domain: string;
  port: number;
  envKeys: string[];
  commitSha: string;
  cloneRepo?: boolean;
}): Promise<{ appDirRel: string; filesWritten: string[]; cloneResult?: { cloned: boolean; message: string } | null }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/deployments/sync', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as {
    appDirRel: string;
    filesWritten: string[];
    cloneResult?: { cloned: boolean; message: string } | null;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || 'Failed to write deployment manifests.');
  }
  return body;
}

export async function getNativeSshx(vpsId: string): Promise<{ installed: boolean; session: NativeSshxSession | null }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/sshx/native/${encodeURIComponent(vpsId)}`, { headers });
  if (!res.ok) return { installed: false, session: null };
  return (await res.json()) as { installed: boolean; session: NativeSshxSession | null };
}

export async function startNativeSshxApi(payload: {
  vpsId: string;
  hostname: string;
  region: string;
  osImage: string;
}): Promise<NativeSshxSession> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/sshx/native/start', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as NativeSshxSession & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'Failed to launch native sshx.');
  }
  return body;
}

export async function stopNativeSshxApi(id: string): Promise<void> {
  const headers = await getAuthHeaders();
  await fetch(`/api/sshx/native/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers,
  });
}

export async function getPinggyTunnel(vpsId: string): Promise<PinggyTunnelSession | null> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/pinggy/${encodeURIComponent(vpsId)}`, { headers });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { session?: PinggyTunnelSession | null };
  return body.session || null;
}

export async function startPinggyTunnelApi(payload: {
  vpsId: string;
  hostname: string;
  region: string;
  osImage: string;
  pinggyToken?: string;
}): Promise<PinggyTunnelSession> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/pinggy/start', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as PinggyTunnelSession & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'Failed to launch Pinggy SSH tunnel.');
  }
  return body;
}

export async function stopPinggyTunnelApi(id: string): Promise<void> {
  const headers = await getAuthHeaders();
  await fetch(`/api/pinggy/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers,
  });
}

export async function registerSshxRelay(payload: {
  vpsId: string;
  hostname: string;
  region: string;
  osImage: string;
  shareToken: string;
  accessMode: 'read-only' | 'read-write';
}): Promise<{ shareToken: string; shareUrl: string; accessMode: 'read-only' | 'read-write'; viewerCount: number }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/sshx/relay', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as {
    shareToken: string;
    shareUrl: string;
    accessMode: 'read-only' | 'read-write';
    viewerCount: number;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || 'Failed to register sshx relay.');
  }
  return body;
}

export async function updateSshxRelay(
  currentToken: string,
  updates: { accessMode?: 'read-only' | 'read-write'; newToken?: string },
): Promise<{ shareToken: string; shareUrl: string; accessMode: 'read-only' | 'read-write' }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/sshx/relay/${encodeURIComponent(currentToken)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(updates),
  });
  const body = (await res.json().catch(() => ({}))) as {
    shareToken: string;
    shareUrl: string;
    accessMode: 'read-only' | 'read-write';
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error || 'Failed to update sshx relay.');
  }
  return body;
}

export async function closeSshxRelay(token: string): Promise<void> {
  const headers = await getAuthHeaders();
  await fetch(`/api/sshx/relay/${encodeURIComponent(token)}`, {
    method: 'DELETE',
    headers,
  });
}

export async function execSharedSshx(token: string, command: string): Promise<CliExecResponse> {
  const res = await fetch(`/api/sshx/relay/${encodeURIComponent(token)}/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command }),
  });
  const body = (await res.json().catch(() => ({}))) as CliExecResponse & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'Shared command failed.');
  }
  return body;
}
