import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  GitBranch,
  Plus,
  Rocket,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  DeploymentRecord,
  DeployStack,
  DeployStatus,
  STACK_LABELS,
  VpsInstance,
  VpsStatus,
} from '../lib/types';
import { formatRelativeTime, validateDeploymentInput } from '../lib/validation';

interface DeploymentsViewProps {
  vpsList: VpsInstance[];
  deployments: DeploymentRecord[];
  initialVpsId: string | null;
  canWrite: boolean;
  showCreateModal: boolean;
  setShowCreateModal: (open: boolean) => void;
  onTriggerDeploy: (params: {
    vpsId: string;
    vpsHostname: string;
    appName: string;
    repoUrl: string;
    branch: string;
    stack: DeployStack;
    domain: string;
    port: number;
    envKeys: string[];
    autoDeployOnPush: boolean;
  }) => Promise<void>;
  onRedeploy: (dep: DeploymentRecord) => Promise<void>;
  onRollback: (dep: DeploymentRecord) => Promise<void>;
}

export function DeploymentsView({
  vpsList,
  deployments,
  initialVpsId,
  canWrite,
  showCreateModal,
  setShowCreateModal,
  onTriggerDeploy,
  onRedeploy,
  onRollback,
}: DeploymentsViewProps) {
  const runningNodes = vpsList.filter((v) => v.status === VpsStatus.RUNNING);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | DeployStatus>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [vpsId, setVpsId] = useState(initialVpsId || runningNodes[0]?.id || '');
  const [appName, setAppName] = useState('api-gateway');
  const [repoUrl, setRepoUrl] = useState('https://github.com/rackline/api-gateway');
  const [branch, setBranch] = useState('main');
  const [stack, setStack] = useState<DeployStack>(DeployStack.DOCKER);
  const [domain, setDomain] = useState('api.example.cloud');
  const [port, setPort] = useState<number>(STACK_LABELS[DeployStack.DOCKER].defaultPort);
  const [envKeysRaw, setEnvKeysRaw] = useState('DATABASE_URL, REDIS_URL, JWT_SECRET');
  const [autoDeployOnPush, setAutoDeployOnPush] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const filtered = deployments.filter((dep) => {
    const matchesSearch =
      dep.appName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      dep.domain.toLowerCase().includes(searchTerm.toLowerCase()) ||
      dep.branch.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'all' || dep.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const handleStackChange = (nextStack: DeployStack) => {
    setStack(nextStack);
    setPort(STACK_LABELS[nextStack].defaultPort);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetNode = runningNodes.find((v) => v.id === (vpsId || runningNodes[0]?.id));
    if (!targetNode) {
      setFormError('Select a running 64 GB VPS node first.');
      return;
    }

    const validation = validateDeploymentInput({
      appName,
      repoUrl,
      branch,
      domain,
      port: Number(port),
      envKeysRaw,
    });
    if (validation.error) {
      setFormError(validation.error);
      return;
    }

    setFormError(null);
    setSubmitting(true);
    try {
      await onTriggerDeploy({
        vpsId: targetNode.id,
        vpsHostname: targetNode.hostname,
        appName: appName.trim(),
        repoUrl: repoUrl.trim(),
        branch: branch.trim(),
        stack,
        domain: domain.trim(),
        port: Number(port),
        envKeys: validation.envKeys,
        autoDeployOnPush,
      });
      setShowCreateModal(false);
      setAppName(`service-${deployments.length + 2}`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Failed to start deployment.');
    } finally {
      setSubmitting(false);
    }
  };

  const getVpsHostname = (id: string) =>
    vpsList.find((v) => v.id === id)?.hostname || id.slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Automated Deployments
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Staged build pipelines, HTTPS reverse proxy routing, and one-click rollbacks
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!vpsId && runningNodes[0]) setVpsId(runningNodes[0].id);
            setShowCreateModal(true);
          }}
          disabled={!canWrite || runningNodes.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New deployment
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search app, domain, or branch..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {(['all', DeployStatus.DEPLOYED, DeployStatus.BUILDING, DeployStatus.ROLLED_BACK] as const).map((st) => (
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
              {st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {/* Deployment List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <Rocket className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-900 mb-1">
            {runningNodes.length === 0
              ? 'Provision a running VPS before deploying'
              : deployments.length === 0
              ? 'No automated deployments yet'
              : 'No deployments match your filter'}
          </p>
          <p className="text-sm text-slate-500 mb-5">
            Connect a Git repository and stack preset to deploy straight onto your 64 GB RAM / 32 vCore node.
          </p>
          {runningNodes.length > 0 && deployments.length === 0 && canWrite && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Create first deployment
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
          {filtered.map((dep) => {
            const isExpanded = expandedId === dep.id;
            const statusColor =
              dep.status === DeployStatus.DEPLOYED
                ? 'text-green-700'
                : dep.status === DeployStatus.BUILDING || dep.status === DeployStatus.QUEUED
                ? 'text-blue-700'
                : dep.status === DeployStatus.ROLLED_BACK
                ? 'text-amber-700'
                : 'text-red-700';

            return (
              <div key={dep.id}>
                <div className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-display text-sm font-semibold text-slate-900">
                        {dep.appName}
                      </span>
                      <span className={`text-xs font-semibold capitalize ${statusColor}`}>
                        {dep.status.replace('_', ' ')}
                      </span>
                      <span className="text-xs font-mono text-slate-400">
                        {dep.commitSha.slice(0, 7)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>{STACK_LABELS[dep.stack]?.label ?? dep.stack}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{dep.domain}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono">
                        <GitBranch className="w-3 h-3" />
                        {dep.branch}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Node: {getVpsHostname(dep.vpsId)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{dep.buildDurationSec}s</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTime(dep.updatedAt?.toDate())}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canWrite && dep.status !== DeployStatus.BUILDING && (
                      <>
                        <button
                          type="button"
                          onClick={() => onRedeploy(dep)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                        >
                          <Rocket className="w-3.5 h-3.5" />
                          Redeploy
                        </button>
                        {dep.status === DeployStatus.DEPLOYED && (
                          <button
                            type="button"
                            onClick={() => onRollback(dep)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Rollback
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : dep.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg"
                    >
                      Logs
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-5 pb-5 bg-slate-50 border-t border-slate-100 space-y-3 pt-4">
                    <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-600">
                      <span>Repository: <span className="font-mono text-slate-900">{dep.repoUrl}</span></span>
                      <span>Port: <span className="font-mono tabular-nums text-slate-900">{dep.port}</span></span>
                      <span>Auto-deploy on push: <span className="font-medium text-slate-900">{dep.autoDeployOnPush ? 'On' : 'Off'}</span></span>
                      <span>
                        Env keys:{' '}
                        <span className="font-mono text-slate-900">
                          {dep.envKeys.length ? dep.envKeys.join(', ') : 'None'}
                        </span>
                      </span>
                    </div>
                    <pre className="p-4 rounded-lg bg-[#0B1120] text-slate-200 font-mono text-xs leading-relaxed overflow-x-auto whitespace-pre-wrap">
                      {dep.logSummary}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create Deployment Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Trigger automated deployment
                </h2>
                <p className="text-xs text-slate-500">
                  Builds and deploys directly into /srv/apps on your target R-64 VPS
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

            <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto overscroll-contain">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Target VPS Node
                  </label>
                  <select
                    value={vpsId || runningNodes[0]?.id || ''}
                    onChange={(e) => setVpsId(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  >
                    {runningNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.hostname} ({n.region})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Stack Preset
                  </label>
                  <select
                    value={stack}
                    onChange={(e) => handleStackChange(e.target.value as DeployStack)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  >
                    {Object.entries(STACK_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Application Name
                  </label>
                  <input
                    type="text"
                    value={appName}
                    onChange={(e) => setAppName(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Branch
                  </label>
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Git Repository URL
                </label>
                <input
                  type="url"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Public Domain (Auto HTTPS)
                  </label>
                  <input
                    type="text"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Internal Port
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(Number(e.target.value))}
                    required
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Environment Variable Keys (comma-separated, max 15)
                </label>
                <input
                  type="text"
                  value={envKeysRaw}
                  onChange={(e) => setEnvKeysRaw(e.target.value)}
                  placeholder="DATABASE_URL, REDIS_URL, API_KEY"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
                <p className="text-xs text-slate-500 mt-1">
                  Key names only — never store raw secrets in browser logs.
                </p>
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDeployOnPush}
                  onChange={(e) => setAutoDeployOnPush(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                Automatically redeploy on webhook push to <span className="font-mono text-xs">{branch || 'main'}</span>
              </label>

              {formError && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
                >
                  {submitting ? 'Deploying...' : 'Start deployment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
