import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Lock, Terminal as TerminalIcon, Users } from 'lucide-react';
import { execSharedSshx, type RelayEntry } from '../lib/cliApi';

interface SharedSshxPageProps {
  shareToken: string;
  onExit: () => void;
}

export function SharedSshxPage({ shareToken, onExit }: SharedSshxPageProps) {
  const [hostname, setHostname] = useState<string>('connecting...');
  const [accessMode, setAccessMode] = useState<'read-only' | 'read-write'>('read-only');
  const [cwd, setCwd] = useState('/');
  const [entries, setEntries] = useState<RelayEntry[]>([]);
  const [viewerCount, setViewerCount] = useState(1);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [inputCmd, setInputCmd] = useState('');
  const [running, setRunning] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const es = new EventSource(`/api/sshx/relay/${encodeURIComponent(shareToken)}/stream`);

    es.addEventListener('init', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          hostname: string;
          accessMode: 'read-only' | 'read-write';
          cwd: string;
          entries: RelayEntry[];
          viewerCount: number;
        };
        setHostname(data.hostname);
        setAccessMode(data.accessMode);
        setCwd(data.cwd || '/');
        setEntries(data.entries || []);
        setViewerCount(data.viewerCount || 1);
        setConnected(true);
        setStatusError(null);
      } catch {
        setStatusError('Malformed session payload.');
      }
    });

    es.addEventListener('entry', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as { entry: RelayEntry; cwd: string };
        setEntries((prev) => [...prev, data.entry]);
        setCwd(data.cwd || '/');
      } catch {
        // ignore
      }
    });

    es.addEventListener('clear', () => {
      setEntries([]);
    });

    es.addEventListener('meta', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          accessMode: 'read-only' | 'read-write';
          viewerCount: number;
        };
        setAccessMode(data.accessMode);
        setViewerCount(data.viewerCount || 1);
      } catch {
        // ignore
      }
    });

    es.addEventListener('closed', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as { reason?: string };
        setStatusError(data.reason || 'This sshx session has been closed by its owner.');
      } catch {
        setStatusError('This sshx session has been closed.');
      }
      setConnected(false);
      es.close();
    });

    es.onerror = () => {
      setConnected(false);
      setStatusError((curr) => curr || 'Shared sshx session not found, rotated, or disconnected.');
    };

    return () => es.close();
  }, [shareToken]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || entries.length === 0) return;
    el.scrollTop = el.scrollHeight;
  }, [entries.length]);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = inputCmd.trim();
    if (!cmd || accessMode !== 'read-write' || running) return;
    setRunning(true);
    setInputCmd('');
    try {
      await execSharedSshx(shareToken, cmd);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Command failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="h-14 border-b border-slate-800 px-6 flex items-center justify-between gap-4 bg-[#111827]">
        <div className="flex items-center gap-3 min-w-0">
          <TerminalIcon className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="font-mono text-sm font-semibold truncate">{hostname}</span>
          <span className="text-slate-600">·</span>
          <span className="text-xs font-mono text-slate-400 truncate">{shareToken}</span>
        </div>

        <div className="flex items-center gap-4 text-xs text-slate-300 shrink-0">
          <span className="inline-flex items-center gap-1.5 font-mono">
            <Users className="w-3.5 h-3.5 text-slate-400" />
            {viewerCount} viewer{viewerCount === 1 ? '' : 's'}
          </span>
          <span className={accessMode === 'read-write' ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium inline-flex items-center gap-1'}>
            {accessMode === 'read-only' && <Lock className="w-3 h-3" />}
            {accessMode}
          </span>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Console
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-6 flex flex-col min-h-0">
        {statusError && !connected ? (
          <div className="my-auto max-w-lg mx-auto bg-slate-900 border border-slate-800 rounded-xl p-8 text-center">
            <p className="font-display text-base font-semibold text-white mb-2">
              Unable to connect to shared sshx session
            </p>
            <p className="text-sm text-slate-400 mb-6">{statusError}</p>
            <button
              type="button"
              onClick={onExit}
              className="px-4 py-2 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
            >
              Return to Rackline Cloud
            </button>
          </div>
        ) : (
          <div
            ref={scrollRef}
            onClick={() => inputRef.current?.focus({ preventScroll: true })}
            className="flex-1 min-h-[420px] max-h-[calc(100vh-120px)] overflow-y-auto overscroll-contain bg-[#0B1120] border border-slate-800 rounded-xl p-5 font-mono text-[13px] leading-relaxed terminal-scrollbar cursor-text"
          >
            <p className="text-slate-400 mb-4 pb-3 border-b border-slate-800">
              Live shared sshx session · Connected via Server-Sent Events · Mode: {accessMode}
            </p>

            <div className="space-y-3">
              {entries.map((entry) => (
                <div key={entry.id}>
                  <div>
                    <span className="text-emerald-400">{entry.actor}@{hostname}</span>
                    <span className="text-slate-500">:</span>
                    <span className="text-blue-400">{entry.cwd}</span>
                    <span className="text-slate-500 mr-2">$</span>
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

            <form onSubmit={handleRun} className="mt-3 flex items-center">
              <span className="text-emerald-400 shrink-0">guest@{hostname}</span>
              <span className="text-slate-500 shrink-0">:</span>
              <span className="text-blue-400 shrink-0">{cwd}</span>
              <span className="text-slate-500 mr-2 shrink-0">$</span>
              <input
                ref={inputRef}
                type="text"
                value={inputCmd}
                onChange={(e) => setInputCmd(e.target.value)}
                disabled={accessMode !== 'read-write' || running}
                placeholder={
                  accessMode === 'read-only'
                    ? 'Read-only view (owner must enable write access)'
                    : running
                    ? 'Running...'
                    : 'Type a real command...'
                }
                autoComplete="off"
                spellCheck={false}
                className="flex-1 bg-transparent text-slate-100 placeholder:text-slate-600 focus:outline-none min-w-0"
              />
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
