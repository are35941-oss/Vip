import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Share2,
  Terminal as TerminalIcon,
  Unlock,
  Users,
  XCircle,
} from 'lucide-react';
import {
  SshxAccessMode,
  SshxCommandEntry,
  SshxSession,
  SshxStatus,
  VpsInstance,
  VpsStatus,
} from '../lib/types';
import {
  closeSshxRelay,
  execRemoteCli,
  fetchHostRuntimeInfo,
  getNativeSshx,
  registerSshxRelay,
  startNativeSshxApi,
  stopNativeSshxApi,
  updateSshxRelay,
  type HostRuntimeInfo,
  type NativeSshxSession,
} from '../lib/cliApi';
import { listSshxCommands, recordSshxCommand } from '../lib/db';

interface SshxTerminalViewProps {
  uid: string;
  vpsList: VpsInstance[];
  sessions: SshxSession[];
  selectedVpsId: string | null;
  canWrite: boolean;
  onSelectVps: (vpsId: string) => void;
  onOpenSession: (vps: VpsInstance, mode: SshxAccessMode) => Promise<SshxSession>;
  onUpdateShareMode: (session: SshxSession, mode: SshxAccessMode, rotateToken?: boolean) => Promise<string>;
  onCloseSession: (session: SshxSession) => Promise<void>;
  onProvisionShortcut: () => void;
  notify: (message: string, tone?: 'info' | 'error') => void;
}

interface TranscriptLine {
  id: string;
  cwd: string;
  command: string;
  output: string;
  exitCode: number;
  actor?: string;
}

const SHELL_SUGGESTIONS = [
  'help',
  'ls -la',
  'tree',
  'cat README.md',
  'uname -a',
  'nproc',
  'free -h',
  'df -h',
  'node -v',
  'python3 --version',
  'git --version',
  'git init',
  'git status',
  'sshx',
  'rackline info',
  'rackline apps',
  'mkdir demo',
  'clear',
];

export function SshxTerminalView({
  uid,
  vpsList,
  sessions,
  selectedVpsId,
  canWrite,
  onSelectVps,
  onOpenSession,
  onUpdateShareMode,
  onCloseSession,
  onProvisionShortcut,
  notify,
}: SshxTerminalViewProps) {
  const runningNodes = vpsList.filter((v) => v.status === VpsStatus.RUNNING);
  const activeVps =
    runningNodes.find((v) => v.id === selectedVpsId) || runningNodes[0] || null;

  const activeSession = useMemo(() => {
    if (!activeVps) return null;
    return (
      sessions.find((s) => s.vpsId === activeVps.id && s.status === SshxStatus.ACTIVE) || null
    );
  }, [activeVps, sessions]);

  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [cwd, setCwd] = useState('/');
  const [inputCmd, setInputCmd] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [loadingCmds, setLoadingCmds] = useState(false);
  const [openingSession, setOpeningSession] = useState(false);
  const [runningCmd, setRunningCmd] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [runtimeInfo, setRuntimeInfo] = useState<HostRuntimeInfo | null>(null);
  const [viewerCount, setViewerCount] = useState(1);
  const [nativeSession, setNativeSession] = useState<NativeSshxSession | null>(null);
  const [startingNative, setStartingNative] = useState(false);

  const terminalScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchHostRuntimeInfo()
      .then((info) => {
        if (mounted) setRuntimeInfo(info);
      })
      .catch(() => {
        // leave null
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!activeVps) {
      setNativeSession(null);
      return;
    }
    let mounted = true;
    getNativeSshx(activeVps.id)
      .then((res) => {
        if (mounted) setNativeSession(res.session);
      })
      .catch(() => {
        if (mounted) setNativeSession(null);
      });
    return () => {
      mounted = false;
    };
  }, [activeVps?.id]);

  // Load persisted history from Firestore and register the real live backend SSE relay
  useEffect(() => {
    let cancelled = false;
    let es: EventSource | null = null;

    async function syncSession() {
      if (!activeSession || !activeVps) {
        setLines([]);
        setCwd('/');
        setViewerCount(1);
        return;
      }

      setLoadingCmds(true);
      try {
        const saved = await listSshxCommands(activeSession.id);
        if (cancelled) return;
        const normalizedCwd = activeSession.workingDir?.startsWith('/root')
          ? '/'
          : activeSession.workingDir || '/';
        setCwd(normalizedCwd);
        setLines(
          saved.map((entry: SshxCommandEntry) => ({
            id: entry.cmdId,
            cwd: '/',
            command: entry.command,
            output: entry.output,
            exitCode: entry.exitCode,
          })),
        );
        setHistory(saved.map((s) => s.command));
        setHistoryIdx(-1);

        // Register session on the live Express relay so share links really work across tabs
        await registerSshxRelay({
          vpsId: activeVps.id,
          hostname: activeVps.hostname,
          region: activeVps.region,
          osImage: activeVps.osImage,
          shareToken: activeSession.shareToken,
          accessMode: activeSession.accessMode,
        });

        if (cancelled) return;

        // Subscribe to real SSE updates so guest commands in shared tabs appear live here too
        es = new EventSource(`/api/sshx/relay/${encodeURIComponent(activeSession.shareToken)}/stream`);
        es.addEventListener('meta', (ev) => {
          try {
            const data = JSON.parse((ev as MessageEvent).data) as { viewerCount?: number };
            if (typeof data.viewerCount === 'number') setViewerCount(Math.max(1, data.viewerCount));
          } catch {
            // ignore
          }
        });
        es.addEventListener('entry', (ev) => {
          try {
            const data = JSON.parse((ev as MessageEvent).data) as {
              entry: {
                id: string;
                cwd: string;
                command: string;
                output: string;
                exitCode: number;
                actor: string;
              };
              cwd: string;
            };
            if (data.entry.actor === 'guest') {
              setLines((prev) =>
                prev.some((l) => l.id === data.entry.id)
                  ? prev
                  : [
                      ...prev,
                      {
                        id: data.entry.id,
                        cwd: data.entry.cwd,
                        command: data.entry.command,
                        output: data.entry.output,
                        exitCode: data.entry.exitCode,
                        actor: 'guest',
                      },
                    ],
              );
              setCwd(data.cwd || '/');
            }
          } catch {
            // ignore
          }
        });
      } catch (err) {
        if (!cancelled) {
          notify(err instanceof Error ? err.message : 'Unable to sync sshx session.', 'error');
        }
      } finally {
        if (!cancelled) setLoadingCmds(false);
      }
    }

    syncSession();
    return () => {
      cancelled = true;
      if (es) es.close();
    };
  }, [activeSession?.id, activeSession?.shareToken, activeVps?.id]);

  useEffect(() => {
    const el = terminalScrollRef.current;
    if (!el || lines.length === 0) return;
    el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  const handleStartSession = async (mode: SshxAccessMode) => {
    if (!activeVps) return;
    setOpeningSession(true);
    try {
      const created = await onOpenSession(activeVps, mode);
      await registerSshxRelay({
        vpsId: activeVps.id,
        hostname: activeVps.hostname,
        region: activeVps.region,
        osImage: activeVps.osImage,
        shareToken: created.shareToken,
        accessMode: mode,
      });
      setLines([]);
      setCwd('/');
      notify(`Real sshx session opened on ${activeVps.hostname}`);
      setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 100);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Failed to open sshx session.', 'error');
    } finally {
      setOpeningSession(false);
    }
  };

  const handleToggleShareMode = async (rotateToken = false) => {
    if (!activeSession) return;
    const nextMode = rotateToken
      ? activeSession.accessMode
      : activeSession.accessMode === SshxAccessMode.READ_ONLY
      ? SshxAccessMode.READ_WRITE
      : SshxAccessMode.READ_ONLY;

    try {
      const oldToken = activeSession.shareToken;
      const newToken = await onUpdateShareMode(activeSession, nextMode, rotateToken);
      await updateSshxRelay(oldToken, {
        accessMode: nextMode,
        ...(rotateToken ? { newToken } : {}),
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update relay.', 'error');
    }
  };

  const handleClose = async () => {
    if (!activeSession) return;
    try {
      await closeSshxRelay(activeSession.shareToken);
      await onCloseSession(activeSession);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to close session.', 'error');
    }
  };

  const handleRunCommand = async (raw: string) => {
    const command = raw.trim();
    if (!command || !activeVps || !activeSession || runningCmd) return;
    if (activeSession.accessMode === SshxAccessMode.READ_ONLY) {
      notify('Session is read-only. Switch to read-write mode to execute commands.', 'error');
      return;
    }

    setHistory((prev) => [...prev, command]);
    setHistoryIdx(-1);
    setInputCmd('');
    setRunningCmd(true);

    try {
      const result = await execRemoteCli({
        vpsId: activeVps.id,
        hostname: activeVps.hostname,
        region: activeVps.region,
        osImage: activeVps.osImage,
        command,
        cwd,
        shareToken: activeSession.shareToken,
        accessMode: activeSession.accessMode,
      });

      if (result.clear) {
        setLines([]);
        return;
      }

      const tempId = `cmd-${Date.now()}`;
      setLines((prev) => [
        ...prev,
        {
          id: tempId,
          cwd,
          command,
          output: result.output,
          exitCode: result.exitCode,
        },
      ]);
      setCwd(result.nextCwd);

      if (canWrite) {
        recordSshxCommand(
          uid,
          activeSession,
          command,
          result.output,
          result.exitCode,
          result.nextCwd,
          activeSession.commandCount + lines.length + 1,
        ).catch(() => {
          // non-blocking history save
        });
      }
    } catch (err) {
      setLines((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          cwd,
          command,
          output: err instanceof Error ? err.message : 'Backend CLI error',
          exitCode: 1,
        },
      ]);
    } finally {
      setRunningCmd(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleRunCommand(inputCmd);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = historyIdx === -1 ? history.length - 1 : Math.max(0, historyIdx - 1);
      setHistoryIdx(nextIdx);
      setInputCmd(history[nextIdx] || '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx === -1) return;
      const nextIdx = historyIdx + 1;
      if (nextIdx >= history.length) {
        setHistoryIdx(-1);
        setInputCmd('');
      } else {
        setHistoryIdx(nextIdx);
        setInputCmd(history[nextIdx] || '');
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const match = SHELL_SUGGESTIONS.find(
        (s) => s.startsWith(inputCmd.trim()) && s !== inputCmd.trim(),
      );
      if (match) setInputCmd(match);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setLines([]);
    }
  };

  const shareUrl = activeSession
    ? `${window.location.origin}/?sshx=${activeSession.shareToken}`
    : '';

  const copyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      notify('Copied live sshx share link — open it in a new tab to test!');
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      notify('Copy failed — copy the token manually.', 'error');
    }
  };

  if (runningNodes.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            sshx Web Terminal
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Real sandboxed server shell & live multi-tab sshx relay
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <TerminalIcon className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-900 mb-1">No running VPS nodes available</p>
          <p className="text-sm text-slate-500 mb-5">
            Start or provision a node to attach a real disk-backed workspace shell and shareable sshx relay.
          </p>
          <button
            type="button"
            onClick={onProvisionShortcut}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Provision VPS
          </button>
        </div>
      </div>
    );
  }

  const isReadOnly = activeSession?.accessMode === SshxAccessMode.READ_ONLY;

  return (
    <div className="space-y-5">
      {/* Header & Node Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            sshx Web Terminal
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {runtimeInfo
              ? `${runtimeInfo.cpuCount} core · ${runtimeInfo.totalMemGb} GiB RAM · ${runtimeInfo.diskTotal} disk · Mode: ${runtimeInfo.fullShellEnabled ? 'Full native bash' : 'Safe sandbox'}`
              : 'Connecting to backend runtime...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={activeVps?.id || ''}
            onChange={(e) => onSelectVps(e.target.value)}
            className="px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
          >
            {runningNodes.map((v) => (
              <option key={v.id} value={v.id}>
                {v.hostname} ({v.ipv4})
              </option>
            ))}
          </select>

          {!activeSession ? (
            <button
              type="button"
              disabled={openingSession || !canWrite}
              onClick={() => handleStartSession(SshxAccessMode.READ_WRITE)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              <TerminalIcon className="w-4 h-4" />
              {openingSession ? 'Launching...' : 'Start sshx session'}
            </button>
          ) : (
            <button
              type="button"
              disabled={!canWrite}
              onClick={handleClose}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <XCircle className="w-4 h-4" />
              Close session
            </button>
          )}
        </div>
      </div>

      {/* Native sshx Binary Status (Railway Dockerfile integration) */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="text-xs text-slate-600 space-y-0.5 min-w-0">
          <p className="font-medium text-slate-900">
            Official sshx binary:{' '}
            <span className={runtimeInfo?.sshxInstalled ? 'text-green-700' : 'text-amber-700'}>
              {runtimeInfo?.sshxInstalled ? 'Installed (ready for live sshx.io PTY)' : 'Not present on this host (auto-installed by Railway Dockerfile)'}
            </span>
          </p>
          {nativeSession?.url ? (
            <p className="font-mono text-blue-700 truncate">
              Live URL:{' '}
              <a href={nativeSession.url} target="_blank" rel="noreferrer" className="underline">
                {nativeSession.url}
              </a>
            </p>
          ) : (
            <p className="text-slate-500">
              Storage: <span className="font-mono">{runtimeInfo?.workspacesDir || './workspaces'}</span> · Full bash:{' '}
              <span className="font-mono">{runtimeInfo?.fullShellEnabled ? 'enabled' : 'sandbox (set ENABLE_FULL_SHELL=true on Railway)'}</span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {nativeSession ? (
            <button
              type="button"
              onClick={async () => {
                await stopNativeSshxApi(nativeSession.id);
                setNativeSession(null);
                notify('Stopped native sshx process');
              }}
              className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg whitespace-nowrap"
            >
              Stop sshx binary
            </button>
          ) : (
            <button
              type="button"
              disabled={!runtimeInfo?.sshxInstalled || !runtimeInfo?.fullShellEnabled || startingNative || !activeVps}
              onClick={async () => {
                if (!activeVps) return;
                setStartingNative(true);
                try {
                  const res = await startNativeSshxApi({
                    vpsId: activeVps.id,
                    hostname: activeVps.hostname,
                    region: activeVps.region,
                    osImage: activeVps.osImage,
                  });
                  setNativeSession(res);
                  if (res.url) notify('Official sshx session launched!');
                  else notify(res.lastError || 'sshx started without returning a URL yet.', 'error');
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Unable to start native sshx.', 'error');
                } finally {
                  setStartingNative(false);
                }
              }}
              className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg whitespace-nowrap"
            >
              {startingNative ? 'Launching sshx...' : 'Launch native sshx.io'}
            </button>
          )}
        </div>
      </div>

      {/* Live Session Toolbar */}
      {activeSession && (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-mono text-slate-900">
              <KeyRound className="w-3.5 h-3.5 text-slate-400" />
              {activeSession.shareToken}
            </span>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <span>
              Mode:{' '}
              <strong className={isReadOnly ? 'text-amber-700' : 'text-green-700'}>
                {activeSession.accessMode}
              </strong>
            </span>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
              <Users className="w-3.5 h-3.5 text-slate-400" />
              {viewerCount} connected
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!canWrite}
              onClick={() => handleToggleShareMode(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              {isReadOnly ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              {isReadOnly ? 'Allow write' : 'Lock read-only'}
            </button>

            <button
              type="button"
              disabled={!canWrite}
              onClick={() => handleToggleShareMode(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Rotate token
            </button>

            <button
              type="button"
              onClick={copyShareUrl}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg whitespace-nowrap"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
              {copiedLink ? 'Copied live link' : 'Copy share link'}
            </button>
          </div>
        </div>
      )}

      {/* Real Terminal Frame */}
      <div className="rounded-xl overflow-hidden border border-slate-800 bg-[#0B1120] text-slate-100">
        <div className="px-4 py-3 bg-[#111827] border-b border-slate-800 flex items-center justify-between gap-4 text-xs font-mono">
          <span className="text-slate-200 truncate">
            sandbox@{activeVps?.hostname}:{cwd}
          </span>
          <div className="flex items-center gap-3 text-slate-400 shrink-0">
            <span>{runtimeInfo ? `Node ${runtimeInfo.nodeVersion}` : 'backend api'}</span>
            {activeSession && (
              <button
                type="button"
                onClick={copyShareUrl}
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
              >
                <Copy className="w-3 h-3" />
                Copy link
              </button>
            )}
          </div>
        </div>

        {!activeSession ? (
          <div className="p-12 text-center">
            <p className="font-mono text-sm text-slate-300 mb-2">
              No active sshx relay session attached to {activeVps?.hostname}.
            </p>
            <p className="text-xs text-slate-400 mb-6">
              Launch a session to run real server-backed CLI commands, edit files on disk, run git, and share a live link across browser tabs.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                disabled={openingSession || !canWrite}
                onClick={() => handleStartSession(SshxAccessMode.READ_WRITE)}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
              >
                Open read-write shell
              </button>
              <button
                type="button"
                disabled={openingSession || !canWrite}
                onClick={() => handleStartSession(SshxAccessMode.READ_ONLY)}
                className="px-4 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 disabled:opacity-60 rounded-lg"
              >
                Open read-only share
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={terminalScrollRef}
            onClick={() => inputRef.current?.focus({ preventScroll: true })}
            className="p-5 h-[430px] overflow-y-auto overscroll-contain terminal-scrollbar font-mono text-[13px] leading-relaxed cursor-text"
          >
            <div className="text-slate-400 mb-4 pb-3 border-b border-slate-800/80">
              <p className="text-slate-200">
                Real server sandbox attached to {activeVps?.hostname} (confined disk workspace + live SSE sshx relay)
              </p>
              <p className="mt-0.5">
                {runtimeInfo
                  ? `Host: Linux ${runtimeInfo.release} (${runtimeInfo.arch}) · ${runtimeInfo.cpuCount} core · ${runtimeInfo.totalMemGb} GiB RAM · Tools: ${runtimeInfo.availableTools.join(', ')}`
                  : 'Inspecting real host runtime...'}
              </p>
              <p className="mt-0.5">
                Try real commands: <span className="text-blue-400">ls -la</span>,{' '}
                <span className="text-blue-400">uname -a</span>,{' '}
                <span className="text-blue-400">git init</span>,{' '}
                <span className="text-blue-400">echo "hello" &gt; notes.txt</span>,{' '}
                <span className="text-blue-400">sshx</span>, or <span className="text-blue-400">help</span>.
              </p>
            </div>

            {loadingCmds && (
              <p className="text-slate-500 text-xs mb-3">Loading session history & syncing relay...</p>
            )}

            <div className="space-y-3">
              {lines.map((entry) => (
                <div key={entry.id}>
                  <div className="flex flex-wrap gap-x-0">
                    <span className="text-emerald-400">
                      {entry.actor || 'sandbox'}@{activeVps?.hostname}
                    </span>
                    <span className="text-slate-400">:</span>
                    <span className="text-blue-400">{entry.cwd}</span>
                    <span className="text-slate-400 mr-2">$</span>
                    <span className="text-slate-100 break-all">{entry.command}</span>
                  </div>
                  {entry.output && (
                    <pre
                      className={`mt-1 whitespace-pre-wrap break-words ${
                        entry.exitCode !== 0 ? 'text-red-300' : 'text-slate-300'
                      }`}
                    >
                      {entry.output}
                    </pre>
                  )}
                </div>
              ))}
            </div>

            <div className="mt-3 flex items-center gap-0">
              <span className="text-emerald-400 shrink-0">sandbox@{activeVps?.hostname}</span>
              <span className="text-slate-400 shrink-0">:</span>
              <span className="text-blue-400 shrink-0">{cwd}</span>
              <span className="text-slate-400 mr-2 shrink-0">$</span>
              <input
                ref={inputRef}
                type="text"
                value={inputCmd}
                onChange={(e) => setInputCmd(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isReadOnly || runningCmd}
                placeholder={
                  isReadOnly
                    ? 'Session locked (read-only)'
                    : runningCmd
                    ? 'Executing...'
                    : 'Run real command (Tab to complete)...'
                }
                autoComplete="off"
                spellCheck={false}
                className="flex-1 bg-transparent text-slate-100 placeholder:text-slate-600 focus:outline-none min-w-0"
              />
            </div>
          </div>
        )}

        {/* Quick Command Strip */}
        {activeSession && (
          <div className="px-4 py-2.5 bg-[#111827] border-t border-slate-800 flex items-center gap-2 overflow-x-auto">
            <span className="text-[11px] font-mono text-slate-500 shrink-0 mr-1">Quick run:</span>
            {['rackline info', 'ls -la', 'tree', 'uname -a', 'free -h', 'df -h', 'node -v', 'git --version', 'sshx', 'clear'].map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={isReadOnly || runningCmd}
                onClick={() => handleRunCommand(cmd)}
                className="px-2.5 py-1 text-[11px] font-mono text-slate-300 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 rounded border border-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                {cmd}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
