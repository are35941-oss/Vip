import { BLUEPRINT_LIMITS } from './types';

export function sanitizeId(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, BLUEPRINT_LIMITS.idMax);
}

export function generateRecordId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return sanitizeId(`${prefix}-${Date.now().toString(36)}-${rand}`);
}

export function generateShareToken(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'shx_';
  for (let i = 0; i < 20; i += 1) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export function generateCommitSha(): string {
  const hex = '0123456789abcdef';
  let sha = '';
  for (let i = 0; i < 12; i += 1) {
    sha += hex.charAt(Math.floor(Math.random() * hex.length));
  }
  return sha;
}

export function generateIpv4(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const b = 10 + (hash % 200);
  const c = 1 + ((hash >>> 8) % 240);
  const d = 10 + ((hash >>> 16) % 230);
  return `103.${b}.${c}.${d}`;
}

export function generateIpv6(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 33 + seed.charCodeAt(i)) >>> 0;
  }
  const seg1 = ((hash >>> 4) & 0xffff).toString(16).padStart(4, '0');
  const seg2 = ((hash >>> 12) & 0xffff).toString(16).padStart(4, '0');
  return `2406:da14:${seg1}:${seg2}::1`;
}

export function generateSshFingerprint(seed: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let hash = 7;
  let out = 'SHA256:';
  for (let i = 0; i < 28; i += 1) {
    hash = (hash * 37 + seed.charCodeAt(i % seed.length) + i) >>> 0;
    out += chars.charAt(hash % chars.length);
  }
  return out;
}

export function validateHostname(hostname: string): string | null {
  const cleaned = hostname.trim().toLowerCase();
  if (cleaned.length < BLUEPRINT_LIMITS.hostnameMin || cleaned.length > BLUEPRINT_LIMITS.hostnameMax) {
    return `Hostname must be ${BLUEPRINT_LIMITS.hostnameMin}–${BLUEPRINT_LIMITS.hostnameMax} characters.`;
  }
  if (!BLUEPRINT_LIMITS.hostnamePattern.test(cleaned)) {
    return 'Use lowercase letters, digits, and hyphens only (no leading/trailing hyphen).';
  }
  return null;
}

export function validateDeploymentInput(input: {
  appName: string;
  repoUrl: string;
  branch: string;
  domain: string;
  port: number;
  envKeysRaw: string;
}): { error: string | null; envKeys: string[] } {
  const name = input.appName.trim();
  if (name.length < BLUEPRINT_LIMITS.appNameMin || name.length > BLUEPRINT_LIMITS.appNameMax) {
    return { error: `App name must be ${BLUEPRINT_LIMITS.appNameMin}–${BLUEPRINT_LIMITS.appNameMax} characters.`, envKeys: [] };
  }
  if (!BLUEPRINT_LIMITS.appNamePattern.test(name)) {
    return { error: 'App name must start with a letter or digit and use letters, numbers, _, -, or . only.', envKeys: [] };
  }

  const repo = input.repoUrl.trim();
  if (repo.length < BLUEPRINT_LIMITS.repoUrlMin || repo.length > BLUEPRINT_LIMITS.repoUrlMax) {
    return { error: 'Enter a valid Git repository URL (8–300 characters).', envKeys: [] };
  }
  if (!/^https?:\/\/.+|^git@.+/.test(repo)) {
    return { error: 'Repository URL must start with https:// or git@.', envKeys: [] };
  }

  const branch = input.branch.trim();
  if (!branch || branch.length > BLUEPRINT_LIMITS.branchMax) {
    return { error: 'Branch name is required (max 80 chars).', envKeys: [] };
  }

  const domain = input.domain.trim();
  if (domain.length < 3 || domain.length > BLUEPRINT_LIMITS.domainMax) {
    return { error: 'Domain must be 3–120 characters.', envKeys: [] };
  }

  if (!Number.isFinite(input.port) || input.port < 1 || input.port > 65535) {
    return { error: 'Port must be between 1 and 65535.', envKeys: [] };
  }

  const parsedKeys = input.envKeysRaw
    .split(/[\n,]+/)
    .map((k) => k.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_'))
    .filter((k) => k.length > 0)
    .slice(0, BLUEPRINT_LIMITS.envKeysMax)
    .map((k) => k.slice(0, BLUEPRINT_LIMITS.envKeyMaxLen));

  return { error: null, envKeys: Array.from(new Set(parsedKeys)) };
}

export function truncate(value: string, maxLen: number): string {
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

export function formatRelativeTime(dateLike: Date | null | undefined): string {
  if (!dateLike) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - dateLike.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}
