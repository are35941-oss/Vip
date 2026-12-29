import { Timestamp } from 'firebase/firestore';

export enum UserRole {
  ADMIN = 'admin',
  ENGINEER = 'engineer',
  VIEWER = 'viewer',
}

export enum UserStatus {
  ACTIVE = 'active',
  SUSPENDED = 'suspended',
}

export enum VpsRegion {
  AP_SOUTH_1 = 'ap-south-1',
  AP_SOUTHEAST_1 = 'ap-southeast-1',
  EU_CENTRAL_1 = 'eu-central-1',
  US_EAST_1 = 'us-east-1',
  US_WEST_2 = 'us-west-2',
}

export enum OsImage {
  UBUNTU_24 = 'ubuntu-24.04-lts',
  DEBIAN_12 = 'debian-12-bookworm',
  ROCKY_9 = 'rocky-9-enterprise',
  ALPINE_320 = 'alpine-3.20-virt',
}

export enum VpsStatus {
  PROVISIONING = 'provisioning',
  RUNNING = 'running',
  STOPPED = 'stopped',
  RESTARTING = 'restarting',
  TERMINATED = 'terminated',
}

export enum DeployStack {
  DOCKER = 'docker',
  NEXTJS = 'nextjs',
  NODEJS = 'nodejs',
  PYTHON = 'python',
  GO = 'go',
  STATIC = 'static',
}

export enum DeployStatus {
  QUEUED = 'queued',
  BUILDING = 'building',
  DEPLOYED = 'deployed',
  FAILED = 'failed',
  ROLLED_BACK = 'rolled_back',
}

export enum SshxAccessMode {
  READ_ONLY = 'read-only',
  READ_WRITE = 'read-write',
}

export enum SshxStatus {
  ACTIVE = 'active',
  CLOSED = 'closed',
}

export type AuditAction =
  | 'vps_create'
  | 'vps_start'
  | 'vps_stop'
  | 'vps_restart'
  | 'vps_terminate'
  | 'deploy_trigger'
  | 'deploy_rollback'
  | 'sshx_open'
  | 'sshx_close'
  | 'sshx_share'
  | 'user_role_update'
  | 'user_status_update'
  | 'user_quota_update';

export type AuditTargetType = 'vps' | 'deployment' | 'sshx' | 'user';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  role: UserRole;
  status: UserStatus;
  team: string;
  vpsQuota: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface VpsInstance {
  id: string;
  ownerId: string;
  ownerEmail: string;
  hostname: string;
  region: VpsRegion;
  osImage: OsImage;
  ramGb: number;
  vCores: number;
  diskGb: number;
  ipv4: string;
  ipv6: string;
  status: VpsStatus;
  sshxEnabled: boolean;
  sshxSessionId: string;
  sshxReadOnly: boolean;
  sshKeyFingerprint: string;
  cpuUsagePct: number;
  ramUsedGb: number;
  diskUsedGb: number;
  autoBackups: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DeploymentRecord {
  id: string;
  vpsId: string;
  ownerId: string;
  appName: string;
  repoUrl: string;
  branch: string;
  stack: DeployStack;
  domain: string;
  port: number;
  envKeys: string[];
  status: DeployStatus;
  commitSha: string;
  buildDurationSec: number;
  logSummary: string;
  autoDeployOnPush: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SshxSession {
  id: string;
  vpsId: string;
  ownerId: string;
  title: string;
  shareToken: string;
  accessMode: SshxAccessMode;
  status: SshxStatus;
  workingDir: string;
  commandCount: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SshxCommandEntry {
  cmdId: string;
  sessionId: string;
  ownerId: string;
  command: string;
  output: string;
  exitCode: number;
  createdAt?: Timestamp;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorEmail: string;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: string;
  summary: string;
  createdAt?: Timestamp;
}

export const FLAGSHIP_VPS_SPEC = {
  planName: 'R-64 Dedicated',
  ramGb: 64,
  vCores: 32,
  diskGb: 500,
  networkGbps: 10,
  bandwidthTb: 32,
  architecture: 'AMD EPYC 9354P',
  storageType: 'PCIe Gen4 NVMe RAID-10',
} as const;

export const REGION_LABELS: Record<VpsRegion, { label: string; city: string; latencyMs: number }> = {
  [VpsRegion.AP_SOUTH_1]: { label: 'Mumbai', city: 'ap-south-1', latencyMs: 14 },
  [VpsRegion.AP_SOUTHEAST_1]: { label: 'Singapore', city: 'ap-southeast-1', latencyMs: 38 },
  [VpsRegion.EU_CENTRAL_1]: { label: 'Frankfurt', city: 'eu-central-1', latencyMs: 112 },
  [VpsRegion.US_EAST_1]: { label: 'Virginia', city: 'us-east-1', latencyMs: 168 },
  [VpsRegion.US_WEST_2]: { label: 'Oregon', city: 'us-west-2', latencyMs: 194 },
};

export const OS_IMAGE_LABELS: Record<OsImage, { label: string; kernel: string }> = {
  [OsImage.UBUNTU_24]: { label: 'Ubuntu 24.04 LTS', kernel: '6.8.0-49-generic' },
  [OsImage.DEBIAN_12]: { label: 'Debian 12 Bookworm', kernel: '6.1.0-26-amd64' },
  [OsImage.ROCKY_9]: { label: 'Rocky Linux 9', kernel: '5.14.0-427.el9' },
  [OsImage.ALPINE_320]: { label: 'Alpine Linux 3.20', kernel: '6.6.58-0-virt' },
};

export const STACK_LABELS: Record<DeployStack, { label: string; defaultPort: number; buildCmd: string }> = {
  [DeployStack.DOCKER]: { label: 'Docker Compose', defaultPort: 8080, buildCmd: 'docker compose build --pull' },
  [DeployStack.NEXTJS]: { label: 'Next.js SSR', defaultPort: 3000, buildCmd: 'npm ci && npm run build' },
  [DeployStack.NODEJS]: { label: 'Node.js API', defaultPort: 4000, buildCmd: 'npm ci && tsc -p tsconfig.json' },
  [DeployStack.PYTHON]: { label: 'Python / FastAPI', defaultPort: 8000, buildCmd: 'pip install -r requirements.txt' },
  [DeployStack.GO]: { label: 'Go Binary', defaultPort: 8080, buildCmd: 'go build -ldflags="-s -w" ./cmd/server' },
  [DeployStack.STATIC]: { label: 'Static Site (Nginx)', defaultPort: 80, buildCmd: 'npm run build && cp -r dist/* /var/www/' },
};

export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  idMax: 128,
  hostnamePattern: /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/,
  hostnameMin: 3,
  hostnameMax: 64,
  appNamePattern: /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/,
  appNameMin: 2,
  appNameMax: 60,
  repoUrlMin: 8,
  repoUrlMax: 300,
  branchMax: 80,
  domainMax: 120,
  envKeysMax: 15,
  envKeyMaxLen: 64,
  displayNameMax: 80,
  teamMax: 60,
  titleMax: 80,
  cmdMax: 500,
  outputMax: 4000,
  logSummaryMax: 4000,
  summaryMax: 240,
} as const;
