import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  ensureWorkspaceDir,
  executeCliCommand,
  getHostRuntimeInfo,
  gitCloneIntoAppDir,
  resolveConfinedPath,
  runFullBashCommand,
  sanitizeSegment,
  writeDeploymentManifests,
} from './server/cliEngine.js';
import {
  findSshxBinary,
  getNativeSshxStatus,
  startNativeSshx,
  stopAllNativeSshx,
  stopNativeSshx,
} from './server/sshxManager.js';
import {
  getPinggyStatus,
  startPinggyTunnel,
  stopAllPinggyTunnels,
  stopPinggyTunnel,
} from './server/pinggyManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
  projectId: string;
};

// Token verification with verifyIdToken(token) needs no IAM and works on any project.
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const WORKSPACES_BASE = path.resolve(
  process.env.WORKSPACES_DIR || path.join(__dirname, 'workspaces'),
);
fs.mkdirSync(WORKSPACES_BASE, { recursive: true });

const FULL_SHELL_ENV = process.env.ENABLE_FULL_SHELL === 'true';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'are35941@gmail.com').trim().toLowerCase();

interface RelayEntry {
  id: string;
  cwd: string;
  command: string;
  output: string;
  exitCode: number;
  actor: string;
  ts: string;
}

interface ActiveRelaySession {
  shareToken: string;
  vpsId: string;
  ownerId: string;
  ownerEmail: string;
  hostname: string;
  region: string;
  osImage: string;
  accessMode: 'read-only' | 'read-write';
  status: 'active' | 'closed';
  cwd: string;
  entries: RelayEntry[];
  clients: Set<Response>;
}

const relaySessions = new Map<string, ActiveRelaySession>();

interface AuthedRequest extends Request {
  user?: { uid: string; email: string; emailVerified: boolean };
}

function isFullShellAllowedFor(user: { email: string; emailVerified: boolean }): boolean {
  return FULL_SHELL_ENV && user.emailVerified && user.email.toLowerCase() === ADMIN_EMAIL;
}

function isNativeSshxAllowedFor(user: { email: string; emailVerified: boolean }): boolean {
  if (!user.emailVerified) return false;
  if (user.email.toLowerCase() === ADMIN_EMAIL) return true;
  return process.env.ALLOW_PUBLIC_SSHX === 'true';
}

async function requireAuth(req: AuthedRequest, res: Response, next: () => void) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Authorization Bearer token.' });
    return;
  }
  const idToken = header.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.user = {
      uid: decoded.uid,
      email: decoded.email || 'user@localhost',
      emailVerified: Boolean(decoded.email_verified),
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
  }
}

function getWorkspacePath(ownerUid: string, vpsId: string): string {
  const safeUid = sanitizeSegment(ownerUid);
  const safeVps = sanitizeSegment(vpsId);
  const target = path.resolve(WORKSPACES_BASE, safeUid, safeVps);
  if (!target.startsWith(WORKSPACES_BASE + path.sep)) {
    throw new Error('Invalid workspace path.');
  }
  return target;
}

function getRequestOrigin(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0] || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0] || req.headers.host || 'localhost:3000';
  return `${proto}://${host}`;
}

function broadcast(session: ActiveRelaySession, event: string, data: unknown) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of session.clients) {
    client.write(payload);
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '128kb' }));

  // Railway healthcheck endpoint (public, zero sensitive info)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      sshxInstalled: Boolean(findSshxBinary()),
      fullShellEnabled: FULL_SHELL_ENV,
      uptimeSec: Math.floor(os.uptime()),
    });
  });

  // Real container runtime metrics & Railway capability discovery
  app.get('/api/runtime/info', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const info = await getHostRuntimeInfo({
        sshxInstalled: Boolean(findSshxBinary()),
        canLaunchNativeSshx: req.user ? isNativeSshxAllowedFor(req.user) : false,
        fullShellEnabled: req.user ? isFullShellAllowedFor(req.user) : false,
        pinggyReady: Boolean(req.user?.emailVerified),
        workspacesDir: WORKSPACES_BASE,
      });
      res.json(info);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect runtime.' });
    }
  });

  // Real CLI execution (full native bash on Railway when ENABLE_FULL_SHELL=true for admin; safe sandbox runner otherwise)
  app.post('/api/cli/exec', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { vpsId, hostname, region, osImage, command, cwd, shareToken, accessMode } = req.body as {
      vpsId?: string;
      hostname?: string;
      region?: string;
      osImage?: string;
      command?: string;
      cwd?: string;
      shareToken?: string;
      accessMode?: 'read-only' | 'read-write';
    };

    if (!vpsId || typeof vpsId !== 'string' || typeof command !== 'string') {
      res.status(400).json({ error: 'vpsId and command are required.' });
      return;
    }

    try {
      const workspaceRoot = getWorkspacePath(user.uid, vpsId);
      const safeHost = sanitizeSegment(hostname || vpsId);
      const safeRegion = sanitizeSegment(region || 'local');
      const safeOs = sanitizeSegment(osImage || 'linux');
      ensureWorkspaceDir(workspaceRoot, safeHost, safeRegion, safeOs);

      const safeCwd = typeof cwd === 'string' && cwd.startsWith('/') ? cwd : '/';
      const relay = shareToken ? relaySessions.get(shareToken) : undefined;

      const result = isFullShellAllowedFor(user)
        ? await runFullBashCommand(command, workspaceRoot, safeCwd)
        : await executeCliCommand(command, {
            workspaceRoot,
            virtualCwd: safeCwd,
            hostname: safeHost,
            region: safeRegion,
            osImage: safeOs,
            origin: getRequestOrigin(req),
            shareToken: relay?.shareToken || shareToken,
            accessMode: relay?.accessMode || accessMode || 'read-write',
            viewerCount: relay ? Math.max(1, relay.clients.size) : 1,
          });

      if (relay && relay.ownerId === user.uid && relay.status === 'active') {
        relay.cwd = result.nextCwd;
        if (result.clear) {
          relay.entries = [];
          broadcast(relay, 'clear', {});
        } else {
          const entry: RelayEntry = {
            id: crypto.randomUUID(),
            cwd: safeCwd,
            command,
            output: result.output,
            exitCode: result.exitCode,
            actor: user.email.split('@')[0],
            ts: new Date().toISOString(),
          };
          relay.entries = [...relay.entries.slice(-150), entry];
          broadcast(relay, 'entry', { entry, cwd: relay.cwd });
        }
      }

      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'CLI execution failed.' });
    }
  });

  // Real native sshx binary lifecycle (works out of the box when deployed on Railway via Dockerfile!)
  app.get('/api/sshx/native/:vpsId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const status = getNativeSshxStatus(req.params.vpsId, user.uid);
    res.json({
      installed: Boolean(findSshxBinary()),
      session: status,
    });
  });

  app.post('/api/sshx/native/start', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!isNativeSshxAllowedFor(user)) {
      res.status(403).json({
        error:
          'Native sshx.io host sessions are restricted to the verified ADMIN_EMAIL (or set ALLOW_PUBLIC_SSHX=true). You can still launch a Pinggy SSH tunnel or web relay.',
      });
      return;
    }

    const { vpsId, hostname, region, osImage } = req.body as {
      vpsId?: string;
      hostname?: string;
      region?: string;
      osImage?: string;
    };
    if (!vpsId || typeof vpsId !== 'string') {
      res.status(400).json({ error: 'vpsId is required.' });
      return;
    }

    try {
      const workspaceRoot = getWorkspacePath(user.uid, vpsId);
      ensureWorkspaceDir(
        workspaceRoot,
        sanitizeSegment(hostname || vpsId),
        sanitizeSegment(region || 'local'),
        sanitizeSegment(osImage || 'linux'),
      );
      const id = `nshx-${crypto.randomBytes(8).toString('hex')}`;
      const session = await startNativeSshx({
        id,
        vpsId,
        ownerId: user.uid,
        workspaceRoot,
      });
      res.json(session);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to launch native sshx.' });
    }
  });

  app.delete('/api/sshx/native/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const stopped = stopNativeSshx(req.params.id, user.uid);
    res.json({ ok: stopped });
  });

  // Real Pinggy TCP SSH Tunnel lifecycle (exposes real tcp://...a.free.pinggy.online:<port> SSH hostname)
  app.get('/api/pinggy/:vpsId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const session = getPinggyStatus(req.params.vpsId, user.uid);
    res.json({ session });
  });

  app.post('/api/pinggy/start', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Verify your email address before opening a Pinggy SSH tunnel.' });
      return;
    }

    const { vpsId, hostname, region, osImage, pinggyToken } = req.body as {
      vpsId?: string;
      hostname?: string;
      region?: string;
      osImage?: string;
      pinggyToken?: string;
    };
    if (!vpsId || typeof vpsId !== 'string') {
      res.status(400).json({ error: 'vpsId is required.' });
      return;
    }

    try {
      const safeHost = sanitizeSegment(hostname || vpsId);
      const safeRegion = sanitizeSegment(region || 'ap-south-1');
      const safeOs = sanitizeSegment(osImage || 'ubuntu-24.04-lts');
      const workspaceRoot = getWorkspacePath(user.uid, vpsId);
      ensureWorkspaceDir(workspaceRoot, safeHost, safeRegion, safeOs);

      const id = `pgy-${crypto.randomBytes(8).toString('hex')}`;
      const session = await startPinggyTunnel({
        id,
        vpsId,
        ownerId: user.uid,
        hostname: safeHost,
        region: safeRegion,
        osImage: safeOs,
        workspaceRoot,
        fullShellAllowed: isFullShellAllowedFor(user),
        pinggyToken: typeof pinggyToken === 'string' ? pinggyToken.trim() : undefined,
      });
      res.json(session);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to start Pinggy SSH tunnel.' });
    }
  });

  app.delete('/api/pinggy/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const stopped = stopPinggyTunnel(req.params.id, user.uid);
    res.json({ ok: stopped });
  });

  // Real deployment manifest writer + optional SSRF-safe git clone
  app.post('/api/deployments/sync', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { vpsId, vpsHostname, region, osImage, appName, repoUrl, branch, stack, domain, port, envKeys, commitSha, cloneRepo } =
      req.body as {
        vpsId?: string;
        vpsHostname?: string;
        region?: string;
        osImage?: string;
        appName?: string;
        repoUrl?: string;
        branch?: string;
        stack?: string;
        domain?: string;
        port?: number;
        envKeys?: string[];
        commitSha?: string;
        cloneRepo?: boolean;
      };

    if (!vpsId || !appName || !domain || !commitSha) {
      res.status(400).json({ error: 'Missing required deployment fields.' });
      return;
    }

    try {
      const workspaceRoot = getWorkspacePath(user.uid, vpsId);
      const result = writeDeploymentManifests(
        workspaceRoot,
        {
          hostname: sanitizeSegment(vpsHostname || vpsId),
          region: sanitizeSegment(region || 'ap-south-1'),
          osImage: sanitizeSegment(osImage || 'ubuntu-24.04-lts'),
        },
        {
          appName: String(appName),
          repoUrl: String(repoUrl || ''),
          branch: String(branch || 'main'),
          stack: String(stack || 'docker'),
          domain: String(domain),
          port: Number(port) || 8080,
          envKeys: Array.isArray(envKeys) ? envKeys.slice(0, 15).map(String) : [],
          commitSha: String(commitSha),
        },
      );

      let cloneResult: { cloned: boolean; message: string } | null = null;
      if (cloneRepo && repoUrl && isFullShellAllowedFor(user)) {
        const appDir = resolveConfinedPath(workspaceRoot, '/', path.join('apps', sanitizeSegment(String(appName))));
        if (appDir) {
          cloneResult = await gitCloneIntoAppDir(String(repoUrl), String(branch || 'main'), appDir);
        }
      }

      res.json({ ok: true, ...result, cloneResult });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Workspace sync failed.' });
    }
  });

  // Register or update an active real SSE sshx relay session (owner-authenticated)
  app.post('/api/sshx/relay', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { vpsId, hostname, region, osImage, shareToken, accessMode } = req.body as {
      vpsId?: string;
      hostname?: string;
      region?: string;
      osImage?: string;
      shareToken?: string;
      accessMode?: 'read-only' | 'read-write';
    };

    const tokenPattern = /^[a-zA-Z0-9_-]{10,64}$/;
    if (!vpsId || !shareToken || typeof shareToken !== 'string' || !tokenPattern.test(shareToken)) {
      res.status(400).json({ error: 'Valid vpsId and shareToken are required.' });
      return;
    }

    const existing = relaySessions.get(shareToken);
    if (existing && existing.ownerId !== user.uid) {
      res.status(403).json({ error: 'Cannot overwrite another user relay token.' });
      return;
    }

    const workspaceRoot = getWorkspacePath(user.uid, vpsId);
    const safeHost = sanitizeSegment(hostname || vpsId);
    const safeRegion = sanitizeSegment(region || 'ap-south-1');
    const safeOs = sanitizeSegment(osImage || 'ubuntu-24.04-lts');
    ensureWorkspaceDir(workspaceRoot, safeHost, safeRegion, safeOs);

    const session: ActiveRelaySession = existing || {
      shareToken,
      vpsId,
      ownerId: user.uid,
      ownerEmail: user.email,
      hostname: safeHost,
      region: safeRegion,
      osImage: safeOs,
      accessMode: accessMode === 'read-only' ? 'read-only' : 'read-write',
      status: 'active',
      cwd: '/',
      entries: [],
      clients: new Set(),
    };

    session.accessMode = accessMode === 'read-only' ? 'read-only' : 'read-write';
    session.status = 'active';
    relaySessions.set(shareToken, session);

    broadcast(session, 'meta', {
      accessMode: session.accessMode,
      status: session.status,
      viewerCount: session.clients.size,
    });

    res.json({
      shareToken: session.shareToken,
      shareUrl: `${getRequestOrigin(req)}/?sshx=${session.shareToken}`,
      accessMode: session.accessMode,
      viewerCount: session.clients.size,
    });
  });

  app.patch('/api/sshx/relay/:token', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const oldToken = req.params.token;
    const session = relaySessions.get(oldToken);
    if (!session) {
      res.status(404).json({ error: 'Relay session not found.' });
      return;
    }
    if (session.ownerId !== user.uid) {
      res.status(403).json({ error: 'Only the session owner can update sharing settings.' });
      return;
    }

    const { accessMode, newToken } = req.body as {
      accessMode?: 'read-only' | 'read-write';
      newToken?: string;
    };

    if (accessMode === 'read-only' || accessMode === 'read-write') {
      session.accessMode = accessMode;
    }

    if (newToken && typeof newToken === 'string' && /^[a-zA-Z0-9_-]{10,64}$/.test(newToken) && newToken !== oldToken) {
      relaySessions.delete(oldToken);
      broadcast(session, 'closed', { reason: 'Share token rotated by owner.' });
      session.clients.clear();
      session.shareToken = newToken;
      relaySessions.set(newToken, session);
    } else {
      broadcast(session, 'meta', {
        accessMode: session.accessMode,
        status: session.status,
        viewerCount: session.clients.size,
      });
    }

    res.json({
      shareToken: session.shareToken,
      shareUrl: `${getRequestOrigin(req)}/?sshx=${session.shareToken}`,
      accessMode: session.accessMode,
    });
  });

  app.delete('/api/sshx/relay/:token', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const token = req.params.token;
    const session = relaySessions.get(token);
    if (!session) {
      res.json({ ok: true });
      return;
    }
    if (session.ownerId !== user.uid) {
      res.status(403).json({ error: 'Only the session owner can close this session.' });
      return;
    }
    session.status = 'closed';
    broadcast(session, 'closed', { reason: 'Session closed by owner.' });
    session.clients.clear();
    relaySessions.delete(token);
    res.json({ ok: true });
  });

  app.get('/api/sshx/relay/:token/info', (req, res) => {
    const session = relaySessions.get(req.params.token);
    if (!session || session.status !== 'active') {
      res.status(404).json({ error: 'Shared sshx session not found or closed.' });
      return;
    }
    res.json({
      shareToken: session.shareToken,
      hostname: session.hostname,
      region: session.region,
      osImage: session.osImage,
      accessMode: session.accessMode,
      status: session.status,
      cwd: session.cwd,
      viewerCount: session.clients.size,
      entries: session.entries,
    });
  });

  app.get('/api/sshx/relay/:token/stream', (req, res) => {
    const session = relaySessions.get(req.params.token);
    if (!session || session.status !== 'active') {
      res.status(404).end();
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    session.clients.add(res);
    res.write(
      `event: init\ndata: ${JSON.stringify({
        hostname: session.hostname,
        accessMode: session.accessMode,
        cwd: session.cwd,
        entries: session.entries,
        viewerCount: session.clients.size,
      })}\n\n`,
    );
    broadcast(session, 'meta', {
      accessMode: session.accessMode,
      status: session.status,
      viewerCount: session.clients.size,
    });

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      session.clients.delete(res);
      broadcast(session, 'meta', {
        accessMode: session.accessMode,
        status: session.status,
        viewerCount: session.clients.size,
      });
    });
  });

  app.post('/api/sshx/relay/:token/exec', async (req, res) => {
    const session = relaySessions.get(req.params.token);
    if (!session || session.status !== 'active') {
      res.status(404).json({ error: 'Shared sshx session not found or closed.' });
      return;
    }
    if (session.accessMode !== 'read-write') {
      res.status(403).json({ error: 'This shared sshx session is read-only.' });
      return;
    }

    const command = typeof req.body?.command === 'string' ? req.body.command : '';
    if (!command.trim()) {
      res.status(400).json({ error: 'Command is required.' });
      return;
    }

    try {
      const workspaceRoot = getWorkspacePath(session.ownerId, session.vpsId);
      const result = await executeCliCommand(command, {
        workspaceRoot,
        virtualCwd: session.cwd,
        hostname: session.hostname,
        region: session.region,
        osImage: session.osImage,
        origin: getRequestOrigin(req),
        shareToken: session.shareToken,
        accessMode: session.accessMode,
        viewerCount: Math.max(1, session.clients.size),
      });

      session.cwd = result.nextCwd;
      if (result.clear) {
        session.entries = [];
        broadcast(session, 'clear', {});
      } else {
        const entry: RelayEntry = {
          id: crypto.randomUUID(),
          cwd: session.cwd,
          command,
          output: result.output,
          exitCode: result.exitCode,
          actor: 'guest',
          ts: new Date().toISOString(),
        };
        session.entries = [...session.entries.slice(-150), entry];
        broadcast(session, 'entry', { entry, cwd: session.cwd });
      }

      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Shared command failed.' });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Rackline Cloud server listening on http://localhost:${port}`);
  });

  const shutdown = () => {
    stopAllNativeSshx();
    stopAllPinggyTunnels();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer();
