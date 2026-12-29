import { useState } from 'react';
import {
  Check,
  Copy,
  HardDrive,
  Play,
  Plus,
  Power,
  RefreshCw,
  Rocket,
  Search,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  FLAGSHIP_VPS_SPEC,
  OS_IMAGE_LABELS,
  OsImage,
  REGION_LABELS,
  VpsInstance,
  VpsRegion,
  VpsStatus,
} from '../lib/types';
import { formatRelativeTime, validateHostname } from '../lib/validation';

interface VpsManagerViewProps {
  vpsList: VpsInstance[];
  quota: number;
  canWrite: boolean;
  onProvision: (params: {
    hostname: string;
    region: VpsRegion;
    osImage: OsImage;
    autoBackups: boolean;
    sshxEnabled: boolean;
  }) => Promise<void>;
  onPowerChange: (vps: VpsInstance, status: VpsStatus) => Promise<void>;
  onToggleBackups: (vps: VpsInstance) => Promise<void>;
  onDelete: (vps: VpsInstance) => Promise<void>;
  onOpenSshx: (vpsId: string) => void;
  onOpenDeployForVps: (vpsId: string) => void;
  showCreateModal: boolean;
  setShowCreateModal: (open: boolean) => void;
}

export function VpsManagerView({
  vpsList,
  quota,
  canWrite,
  onProvision,
  onPowerChange,
  onToggleBackups,
  onDelete,
  onOpenSshx,
  onOpenDeployForVps,
  showCreateModal,
  setShowCreateModal,
}: VpsManagerViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | VpsStatus>('all');
  const [hostname, setHostname] = useState('prod-node-01');
  const [region, setRegion] = useState<VpsRegion>(VpsRegion.AP_SOUTH_1);
  const [osImage, setOsImage] = useState<OsImage>(OsImage.UBUNTU_24);
  const [autoBackups, setAutoBackups] = useState(true);
  const [sshxEnabled, setSshxEnabled] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmTerminate, setConfirmTerminate] = useState<VpsInstance | null>(null);

  const activeCount = vpsList.filter((v) => v.status !== VpsStatus.TERMINATED).length;
  const quotaReached = activeCount >= quota;

  const filtered = vpsList.filter((v) => {
    const matchesSearch =
      v.hostname.toLowerCase().includes(searchTerm.toLowerCase()) ||
      v.ipv4.includes(searchTerm) ||
      v.region.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'all' || v.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateHostname(hostname);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      await onProvision({
        hostname: hostname.trim().toLowerCase(),
        region,
        osImage,
        autoBackups,
        sshxEnabled,
      });
      setShowCreateModal(false);
      setHostname(`prod-node-${String(activeCount + 2).padStart(2, '0')}`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Failed to provision VPS.');
    } finally {
      setSubmitting(false);
    }
  };

  const runAction = async (vpsId: string, fn: () => Promise<void>) => {
    setBusyId(vpsId);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            VPS Instances
          </h1>
          <p className="text-sm text-slate-500 mt-1 tabular-nums">
            {activeCount} of {quota} dedicated R-64 quota slots used (64 GB RAM · 32 vCore · 500 GB NVMe each)
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          disabled={!canWrite || quotaReached}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Provision R-64 Node
        </button>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search hostname, IPv4, or region..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {(['all', VpsStatus.RUNNING, VpsStatus.STOPPED, VpsStatus.TERMINATED] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white text-slate-900 border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Instance Cards */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <HardDrive className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-900 mb-1">
            {vpsList.length === 0 ? 'No dedicated servers created yet' : 'No instances match your filter'}
          </p>
          <p className="text-sm text-slate-500 mb-5">
            {vpsList.length === 0
              ? 'Provision a 64 GB RAM, 32 vCore, 500 GB NVMe VPS with built-in sshx enabled.'
              : 'Adjust your search query or status tab.'}
          </p>
          {vpsList.length === 0 && canWrite && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Create first VPS
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((vps) => {
            const isTerminated = vps.status === VpsStatus.TERMINATED;
            const isRunning = vps.status === VpsStatus.RUNNING;
            const isBusy = busyId === vps.id;

            return (
              <div
                key={vps.id}
                className="bg-white border border-slate-200 rounded-xl p-6 transition-colors"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 pb-5 border-b border-slate-100">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h2 className="font-mono text-base font-semibold text-slate-900">
                        {vps.hostname}
                      </h2>
                      <span
                        className={`text-xs font-semibold capitalize ${
                          isRunning
                            ? 'text-green-700'
                            : vps.status === VpsStatus.STOPPED
                            ? 'text-amber-700'
                            : isTerminated
                            ? 'text-red-700'
                            : 'text-blue-700'
                        }`}
                      >
                        {vps.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {REGION_LABELS[vps.region]?.label ?? vps.region} ({vps.region}) ·{' '}
                      {OS_IMAGE_LABELS[vps.osImage]?.label ?? vps.osImage} · Created{' '}
                      {formatRelativeTime(vps.createdAt?.toDate())}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenSshx(vps.id)}
                      disabled={!isRunning}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      sshx Shell
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenDeployForVps(vps.id)}
                      disabled={!isRunning || !canWrite}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Rocket className="w-3.5 h-3.5" />
                      Deploy
                    </button>

                    {!isTerminated && canWrite && (
                      <>
                        {isRunning ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => runAction(vps.id, () => onPowerChange(vps, VpsStatus.STOPPED))}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap"
                          >
                            <Power className="w-3.5 h-3.5" />
                            Stop
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => runAction(vps.id, () => onPowerChange(vps, VpsStatus.RUNNING))}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-green-700 bg-green-50 border border-green-200 hover:bg-green-100 rounded-lg transition-colors whitespace-nowrap"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Start
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy || !isRunning}
                          onClick={() => runAction(vps.id, () => onPowerChange(vps, VpsStatus.RUNNING))}
                          title="Reboot node"
                          className="p-1.5 text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 rounded-lg transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmTerminate(vps)}
                          title="Terminate node"
                          className="p-1.5 text-red-600 bg-white border border-slate-200 hover:bg-red-50 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    {isTerminated && canWrite && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runAction(vps.id, () => onDelete(vps))}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        Remove record
                      </button>
                    )}
                  </div>
                </div>

                {/* Spec Grid */}
                <div className="pt-5 grid grid-cols-2 md:grid-cols-5 gap-6 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Memory (RAM)</p>
                    <p className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      {vps.ramUsedGb.toFixed(1)} / {vps.ramGb} GB
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Compute (vCore)</p>
                    <p className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      {vps.vCores} vCore ({vps.cpuUsagePct.toFixed(1)}%)
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">NVMe Disk</p>
                    <p className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                      {vps.diskUsedGb.toFixed(1)} / {vps.diskGb} GB
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">IPv4 Address</p>
                    <button
                      type="button"
                      onClick={() => handleCopy(vps.id, vps.ipv4)}
                      className="inline-flex items-center gap-1.5 font-mono tabular-nums font-medium text-slate-900 hover:text-blue-600 mt-0.5"
                    >
                      {vps.ipv4}
                      {copiedId === vps.id ? (
                        <Check className="w-3.5 h-3.5 text-green-600" />
                      ) : (
                        <Copy className="w-3 h-3 text-slate-400" />
                      )}
                    </button>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Daily Backups</p>
                    <button
                      type="button"
                      disabled={!canWrite || isTerminated}
                      onClick={() => onToggleBackups(vps)}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700 disabled:text-slate-400 mt-1"
                    >
                      {vps.autoBackups ? 'Enabled (click to disable)' : 'Disabled (click to enable)'}
                    </button>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono">
                  <span className="truncate">IPv6: {vps.ipv6}</span>
                  <span className="truncate">Key: {vps.sshKeyFingerprint}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Provision VPS Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Provision dedicated VPS
                </h2>
                <p className="text-xs text-slate-500">
                  {FLAGSHIP_VPS_SPEC.planName} · 64 GB RAM · 32 vCore · 500 GB NVMe
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-6 space-y-5 overflow-y-auto overscroll-contain">
              {/* Fixed Hardware Banner */}
              <div className="grid grid-cols-3 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <p className="text-xs text-slate-500">Memory</p>
                  <p className="font-mono font-semibold text-slate-900">64 GB DDR5</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">CPU</p>
                  <p className="font-mono font-semibold text-slate-900">32 vCore</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Disk</p>
                  <p className="font-mono font-semibold text-slate-900">500 GB NVMe</p>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Hostname
                </label>
                <input
                  type="text"
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  placeholder="prod-mumbai-01"
                  required
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                />
                <p className="text-xs text-slate-500 mt-1">
                  Lowercase letters, digits, and hyphens (3–64 characters).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Region
                  </label>
                  <select
                    value={region}
                    onChange={(e) => setRegion(e.target.value as VpsRegion)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                  >
                    {Object.entries(REGION_LABELS).map(([key, info]) => (
                      <option key={key} value={key}>
                        {info.label} ({info.city})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Operating System
                  </label>
                  <select
                    value={osImage}
                    onChange={(e) => setOsImage(e.target.value as OsImage)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                  >
                    {Object.entries(OS_IMAGE_LABELS).map(([key, info]) => (
                      <option key={key} value={key}>
                        {info.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sshxEnabled}
                    onChange={(e) => setSshxEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  Install and enable built-in <span className="font-mono text-xs">sshx</span> web terminal relay
                </label>
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoBackups}
                    onChange={(e) => setAutoBackups(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  Enable automated daily NVMe snapshots
                </label>
              </div>

              {formError && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {submitting ? 'Provisioning...' : 'Provision 64 GB VPS'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Terminate Confirmation Modal */}
      {confirmTerminate && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="font-display text-lg font-semibold text-slate-900 mb-2">
              Terminate {confirmTerminate.hostname}?
            </h3>
            <p className="text-sm text-slate-600 mb-6">
              This locks the 64 GB / 32 vCore / 500 GB NVMe node permanently as terminated. Running
              sshx sessions will no longer accept commands.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmTerminate(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmTerminate;
                  setConfirmTerminate(null);
                  await runAction(target.id, () => onPowerChange(target, VpsStatus.TERMINATED));
                }}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg"
              >
                Terminate node
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
