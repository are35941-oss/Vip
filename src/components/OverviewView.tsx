import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, Plus, Rocket, Terminal } from 'lucide-react';
import {
  AuditLogEntry,
  DeploymentRecord,
  DeployStatus,
  OS_IMAGE_LABELS,
  REGION_LABELS,
  VpsInstance,
  VpsStatus,
} from '../lib/types';
import { formatRelativeTime } from '../lib/validation';

interface OverviewViewProps {
  vpsList: VpsInstance[];
  deployments: DeploymentRecord[];
  auditLogs: AuditLogEntry[];
  onProvisionOpen: () => void;
  onOpenSshx: (vpsId: string) => void;
  onNavigate: (tab: 'vps' | 'deployments' | 'sshx' | 'users') => void;
}

export function OverviewView({
  vpsList,
  deployments,
  auditLogs,
  onProvisionOpen,
  onOpenSshx,
  onNavigate,
}: OverviewViewProps) {
  const activeNodes = vpsList.filter((v) => v.status !== VpsStatus.TERMINATED);
  const runningNodes = activeNodes.filter((v) => v.status === VpsStatus.RUNNING);
  const totalRam = activeNodes.length * 64;
  const totalCores = activeNodes.length * 32;
  const totalDisk = activeNodes.length * 500;
  const liveDeployments = deployments.filter((d) => d.status === DeployStatus.DEPLOYED).length;

  const telemetryData = useMemo(() => {
    const avgCpu =
      runningNodes.length > 0
        ? runningNodes.reduce((acc, v) => acc + v.cpuUsagePct, 0) / runningNodes.length
        : 0;
    const avgRamPct =
      runningNodes.length > 0
        ? runningNodes.reduce((acc, v) => acc + (v.ramUsedGb / 64) * 100, 0) / runningNodes.length
        : 0;

    return [
      { time: '00:00', cpu: Number(Math.max(2, avgCpu * 0.72).toFixed(1)), ram: Number(Math.max(3, avgRamPct * 0.88).toFixed(1)) },
      { time: '04:00', cpu: Number(Math.max(2, avgCpu * 0.65).toFixed(1)), ram: Number(Math.max(3, avgRamPct * 0.91).toFixed(1)) },
      { time: '08:00', cpu: Number(Math.max(3, avgCpu * 1.15).toFixed(1)), ram: Number(Math.max(4, avgRamPct * 1.02).toFixed(1)) },
      { time: '12:00', cpu: Number(Math.max(4, avgCpu * 1.42).toFixed(1)), ram: Number(Math.max(5, avgRamPct * 1.08).toFixed(1)) },
      { time: '16:00', cpu: Number(Math.max(4, avgCpu * 1.28).toFixed(1)), ram: Number(Math.max(5, avgRamPct * 1.12).toFixed(1)) },
      { time: '20:00', cpu: Number(Math.max(3, avgCpu * 0.96).toFixed(1)), ram: Number(Math.max(4, avgRamPct * 1.04).toFixed(1)) },
      { time: 'Now', cpu: Number(avgCpu.toFixed(1)), ram: Number(avgRamPct.toFixed(1)) },
    ];
  }, [runningNodes]);

  return (
    <div className="space-y-8">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Infrastructure overview
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Dedicated 64 GB RAM · 32 vCore · 500 GB NVMe fleet summary
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('deployments')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <Rocket className="w-4 h-4" />
            New deploy
          </button>
          <button
            type="button"
            onClick={onProvisionOpen}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Provision VPS
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 bg-white rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Allocated RAM</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
            {totalRam} GB
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {runningNodes.length} running · {activeNodes.length} total nodes
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Dedicated vCores</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
            {totalCores}
          </p>
          <p className="text-xs text-slate-500 mt-1">32 vCore per R-64 node</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">NVMe Disk Capacity</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
            {totalDisk >= 1000 ? `${(totalDisk / 1000).toFixed(1)} TB` : `${totalDisk} GB`}
          </p>
          <p className="text-xs text-slate-500 mt-1">500 GB PCIe Gen4 RAID-10</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Live Deployments</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-1">
            {liveDeployments}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {deployments.length} total pipeline targets
          </p>
        </div>
      </div>

      {/* Telemetry Chart & Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Fleet utilization profile
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Aggregate CPU and DDR5 RAM percentage across running VPS instances
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-blue-600 inline-block" />
                CPU %
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-slate-700 inline-block" />
                RAM %
              </span>
            </div>
          </div>

          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={telemetryData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="cpuFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563EB" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#2563EB" stopOpacity={0.01} />
                  </linearGradient>
                  <linearGradient id="ramFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#334155" stopOpacity={0.12} />
                    <stop offset="95%" stopColor="#334155" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{ fontSize: 12, fill: '#64748B' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 12, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    boxShadow: 'none',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="cpu"
                  name="CPU %"
                  stroke="#2563EB"
                  strokeWidth={2}
                  fill="url(#cpuFill)"
                />
                <Area
                  type="monotone"
                  dataKey="ram"
                  name="RAM %"
                  stroke="#334155"
                  strokeWidth={1.75}
                  fill="url(#ramFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900">Recent activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('users')}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 whitespace-nowrap"
            >
              Audit log
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {auditLogs.length === 0 ? (
            <p className="text-sm text-slate-500 my-auto py-8 text-center">
              Provision your first 64 GB VPS node to see operational events here.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 overflow-y-auto max-h-[250px]">
              {auditLogs.slice(0, 6).map((log) => (
                <div key={log.id} className="py-3 first:pt-0 last:pb-0">
                  <p className="text-sm text-slate-800 leading-snug">{log.summary}</p>
                  <p className="text-xs text-slate-500 mt-1 font-mono">
                    {log.actorEmail.split('@')[0]} · {formatRelativeTime(log.createdAt?.toDate())}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quick VPS Fleet Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900">Provisioned nodes</h2>
          <button
            type="button"
            onClick={() => onNavigate('vps')}
            className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
          >
            Manage all nodes
          </button>
        </div>

        {activeNodes.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900 mb-1">No VPS nodes provisioned yet</p>
            <p className="text-sm text-slate-500 mb-5">
              Deploy a dedicated 64 GB RAM, 32 vCore, 500 GB NVMe server with built-in sshx access.
            </p>
            <button
              type="button"
              onClick={onProvisionOpen}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Provision first R-64 VPS
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Hostname</th>
                  <th className="px-4 py-3">Region</th>
                  <th className="px-4 py-3">OS Image</th>
                  <th className="px-4 py-3">Hardware</th>
                  <th className="px-4 py-3">IPv4</th>
                  <th className="px-4 py-3">State</th>
                  <th className="px-6 py-3 text-right">Console</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {activeNodes.slice(0, 6).map((vps) => (
                  <tr key={vps.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-6 py-3.5 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {vps.hostname}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">
                      {REGION_LABELS[vps.region]?.label ?? vps.region}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">
                      {OS_IMAGE_LABELS[vps.osImage]?.label ?? vps.osImage}
                    </td>
                    <td className="px-4 py-3.5 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                      {vps.ramGb}G · {vps.vCores}C · {vps.diskGb}G
                    </td>
                    <td className="px-4 py-3.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {vps.ipv4}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`text-xs font-medium capitalize ${
                          vps.status === VpsStatus.RUNNING
                            ? 'text-green-700'
                            : vps.status === VpsStatus.STOPPED
                            ? 'text-amber-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {vps.status}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenSshx(vps.id)}
                        disabled={vps.status !== VpsStatus.RUNNING}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 disabled:text-slate-400 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                        Open sshx
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
