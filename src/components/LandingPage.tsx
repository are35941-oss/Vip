import { ArrowRight, Check, Lock, Server, ShieldCheck, Terminal, Users } from 'lucide-react';
import { FLAGSHIP_VPS_SPEC } from '../lib/types';
import type { AuthModalMode } from './AuthModal';

interface LandingPageProps {
  onOpenAuth: (mode: AuthModalMode) => void;
  onGoogleSignIn: () => void;
  authLoading: boolean;
  authError: string | null;
}

const HERO_IMAGE = '/src/assets/images/hero_datacenter_rack_1798542566112.jpg';
const BLADE_IMAGE = '/src/assets/images/feature_compute_node_1798542566377.jpg';
const AVATAR_LEAD = '/src/assets/images/avatar_admin_lead_1798542567028.jpg';
const AVATAR_DEVOPS = '/src/assets/images/avatar_devops_member_1798542566968.jpg';

const SPEC_ROWS = [
  { label: 'Memory', value: '64 GB DDR5 ECC', detail: 'Dedicated channels, zero ballooning' },
  { label: 'Compute', value: '32 vCore Dedicated', detail: 'AMD EPYC 9354P @ 3.25 GHz base' },
  { label: 'Primary Disk', value: '500 GB NVMe SSD', detail: 'PCIe Gen4 RAID-10 array, 7 GB/s read' },
  { label: 'Network', value: '10 Gbps Uplink', detail: '32 TB monthly egress, IPv4 + /64 IPv6' },
  { label: 'Web Terminal', value: 'Built-in sshx', detail: 'Browser shell with read-only & share tokens' },
  { label: 'Deploy Engine', value: 'Git & Docker CI/CD', detail: 'Automated SSL, reverse proxy, rollbacks' },
];

const REGION_LIST = [
  { code: 'ap-south-1', city: 'Mumbai', latency: '14 ms' },
  { code: 'ap-southeast-1', city: 'Singapore', latency: '38 ms' },
  { code: 'eu-central-1', city: 'Frankfurt', latency: '112 ms' },
  { code: 'us-east-1', city: 'Virginia', latency: '168 ms' },
  { code: 'us-west-2', city: 'Oregon', latency: '194 ms' },
];

export function LandingPage({ onOpenAuth, onGoogleSignIn, authLoading, authError }: LandingPageProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 overflow-x-clip">
      {/* Top Bar Contract: [Brand wordmark] — [4 nav links] — [1 primary action] */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Rackline Cloud
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#hardware" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Hardware
            </a>
            <a href="#terminal" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              sshx Shell
            </a>
            <a href="#deployments" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Deployments
            </a>
            <a href="#access" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Team Access
            </a>
          </nav>

          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            disabled={authLoading}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            Sign in
          </button>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section className="max-w-[1280px] mx-auto px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-xs font-medium text-slate-500 mb-4">
                Dedicated Cloud Compute · 5 Global Regions · Instant Provisioning
              </p>
              <h1
                className="font-display font-bold tracking-tight text-slate-900 leading-[1.08] mb-6"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
              >
                64 GB RAM, 32 vCore, and 500 GB NVMe ready in your browser.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl mb-8">
                Launch dedicated virtual private servers with built-in collaborative{' '}
                <span className="font-mono text-slate-900 font-medium">sshx</span> shell access,
                an automated deployment dashboard for Docker and Git apps, and role-based team
                management.
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  disabled={authLoading}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
                >
                  Create account
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  disabled={authLoading}
                  className="px-5 py-3 text-sm font-semibold text-slate-900 bg-white border border-slate-300 hover:border-slate-400 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Sign in with email
                </button>
                <button
                  type="button"
                  onClick={onGoogleSignIn}
                  disabled={authLoading}
                  className="px-4 py-3 text-sm font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  {authLoading ? 'Connecting...' : 'or Google'}
                </button>
              </div>

              {authError && (
                <p className="mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 max-w-xl">
                  {authError}
                </p>
              )}

              <p className="mt-6 text-xs text-slate-500">
                Email & Password or Google Sign-In · Role-based permissions · Audit trail on every action
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[320px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-200 bg-slate-900">
                <img
                  src={HERO_IMAGE}
                  alt="Modern Rackline Cloud enterprise server corridor with matte slate racks"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent flex flex-col justify-end p-6">
                  <p className="font-mono text-xs text-slate-200 mb-1">
                    {FLAGSHIP_VPS_SPEC.planName} · {FLAGSHIP_VPS_SPEC.architecture}
                  </p>
                  <p className="text-lg font-display font-semibold text-white">
                    64 GB DDR5 ECC · 32 vCore · 500 GB PCIe Gen4 NVMe
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Full-width 4-column spec strip below hero split */}
          <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 border border-slate-200 bg-white rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            <div className="p-6">
              <p className="text-xs font-medium text-slate-500 mb-1">Dedicated Memory</p>
              <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900">64 GB</p>
              <p className="text-xs text-slate-500 mt-1">DDR5 ECC unshared RAM</p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-slate-500 mb-1">CPU Allocation</p>
              <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900">32 vCore</p>
              <p className="text-xs text-slate-500 mt-1">AMD EPYC 9354P compute</p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-slate-500 mb-1">NVMe Storage</p>
              <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900">500 GB</p>
              <p className="text-xs text-slate-500 mt-1">RAID-10 PCIe Gen4 disk</p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-slate-500 mb-1">Terminal Relay</p>
              <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900">sshx</p>
              <p className="text-xs text-slate-500 mt-1">Encrypted browser shell</p>
            </div>
          </div>
        </section>

        {/* 01. Hardware Specification Section */}
        <section id="hardware" className="scroll-mt-20 border-t border-slate-200 bg-white">
          <div className="max-w-[1280px] mx-auto px-6 py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
              <div className="lg:col-span-5">
                <p className="text-xs font-medium text-slate-500 mb-2">01. Dedicated Compute</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900 mb-4" style={{ textWrap: 'balance' }}>
                  Full blade throughput without noisy neighbors.
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed mb-6">
                  Every provisioned node locks 64 GB RAM, 32 vCores, and 500 GB local NVMe storage
                  exclusively to your tenant record. Choose your Linux image and region, and start
                  operating immediately from the browser.
                </p>
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <img
                    src={BLADE_IMAGE}
                    alt="Rackline R-64 bare-metal compute blade with NVMe drive bays"
                    referrerPolicy="no-referrer"
                    className="w-full aspect-[4/3] object-cover"
                  />
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <span className="font-display text-sm font-semibold text-slate-900">
                      R-64 Node Specification Matrix
                    </span>
                    <span className="text-xs font-mono text-slate-500">Fixed Dedicated Profile</span>
                  </div>
                  <div className="divide-y divide-slate-200">
                    {SPEC_ROWS.map((row) => (
                      <div key={row.label} className="px-6 py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <span className="sm:col-span-3 text-sm font-medium text-slate-600">{row.label}</span>
                        <span className="sm:col-span-4 font-mono tabular-nums text-sm font-semibold text-slate-900">
                          {row.value}
                        </span>
                        <span className="sm:col-span-5 text-xs text-slate-500">{row.detail}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-8 grid grid-cols-2 sm:grid-cols-5 gap-4 border-t border-slate-200 pt-6">
                  {REGION_LIST.map((r) => (
                    <div key={r.code}>
                      <p className="text-sm font-semibold text-slate-900">{r.city}</p>
                      <p className="font-mono text-xs text-slate-500">{r.code}</p>
                      <p className="font-mono tabular-nums text-xs text-slate-400 mt-0.5">{r.latency} avg</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 02. Built-in sshx Terminal Section */}
        <section id="terminal" className="scroll-mt-20 border-t border-slate-200 bg-slate-50">
          <div className="max-w-[1280px] mx-auto px-6 py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              <div className="lg:col-span-5">
                <p className="text-xs font-medium text-slate-500 mb-2">02. Built-in sshx</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900 mb-4" style={{ textWrap: 'balance' }}>
                  Collaborative shell built directly into the console.
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed mb-6">
                  Open an encrypted <span className="font-mono text-slate-900">sshx</span> session on
                  any active VPS with zero local SSH configuration. Generate revocable read-only or
                  read-write share tokens and review persisted command history per node.
                </p>
                <ul className="space-y-3 text-sm text-slate-700">
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <span>Live filesystem view synced with your deployed apps under <span className="font-mono text-xs">/srv/apps</span></span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <span>One-click read-only vs read-write access toggling and token rotation</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <span>Inspect CPU, 64 GB RAM, 500 GB NVMe disk, Docker containers, and nginx configs</span>
                  </li>
                </ul>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-xl overflow-hidden border border-slate-800 bg-[#0B1120] text-slate-100">
                  <div className="px-4 py-3 bg-[#111827] border-b border-slate-800 flex items-center justify-between text-xs font-mono text-slate-400">
                    <span className="flex items-center gap-2 text-slate-200">
                      <Terminal className="w-3.5 h-3.5 text-blue-400" />
                      sandbox@prod-node-01:/ — sshx
                    </span>
                    <span>SSE relay · real sandbox CLI</span>
                  </div>
                  <div className="p-5 font-mono text-[13px] leading-relaxed space-y-3 overflow-x-auto">
                    <div>
                      <span className="text-emerald-400">sandbox@prod-node-01</span>
                      <span className="text-slate-400">:</span>
                      <span className="text-blue-400">/</span>
                      <span className="text-slate-400">$ </span>
                      <span className="text-slate-100">ls -la && git --version</span>
                    </div>
                    <pre className="text-slate-300 whitespace-pre">{`README.md  apps/
git version 2.43+`}</pre>
                    <div>
                      <span className="text-emerald-400">sandbox@prod-node-01</span>
                      <span className="text-slate-400">:</span>
                      <span className="text-blue-400">/</span>
                      <span className="text-slate-400">$ </span>
                      <span className="text-slate-100">echo "live file" &gt; notes.txt &amp;&amp; cat notes.txt</span>
                    </div>
                    <pre className="text-slate-300 whitespace-pre">{`live file`}</pre>
                    <div>
                      <span className="text-emerald-400">sandbox@prod-node-01</span>
                      <span className="text-slate-400">:</span>
                      <span className="text-blue-400">/</span>
                      <span className="text-slate-400">$ </span>
                      <span className="text-slate-100">sshx --status</span>
                    </div>
                    <pre className="text-blue-300 whitespace-pre">{`sshx live relay: active
Share URL: <this-app-origin>/?sshx=<session-token>`}</pre>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 03. Automated Deployments & 04. Team Access */}
        <section id="deployments" className="scroll-mt-20 border-t border-slate-200 bg-white">
          <div className="max-w-[1280px] mx-auto px-6 py-20">
            <div className="max-w-2xl mb-12">
              <p className="text-xs font-medium text-slate-500 mb-2">03. Automated Deployment Dashboard</p>
              <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900 mb-3" style={{ textWrap: 'balance' }}>
                From Git branch to live HTTPS service in one workflow.
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Target any running 64 GB / 32 vCore node, choose your runtime stack, configure
                environment key names, and watch the staged pipeline execute with one-click rollback.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 border border-slate-200 rounded-xl divide-y md:divide-y-0 md:divide-x divide-slate-200 bg-white">
              <div className="p-6">
                <Server className="w-5 h-5 text-blue-600 mb-4" />
                <h3 className="font-display text-base font-semibold text-slate-900 mb-2">Multi-Stack Builders</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Pre-configured build pipelines for Docker Compose, Next.js SSR, Node.js APIs,
                  Python FastAPI, Go binaries, and static Nginx sites.
                </p>
              </div>
              <div className="p-6">
                <ShieldCheck className="w-5 h-5 text-blue-600 mb-4" />
                <h3 className="font-display text-base font-semibold text-slate-900 mb-2">Rollback & Audit History</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Every triggered release logs its commit SHA, build duration, output summary, and
                  target node inside an append-only operational ledger.
                </p>
              </div>
              <div className="p-6">
                <Lock className="w-5 h-5 text-blue-600 mb-4" />
                <h3 className="font-display text-base font-semibold text-slate-900 mb-2">Safe Env Declarations</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Declare bounded environment variable key names per service without leaking raw
                  secrets into browser logs or git commits.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 04. Team & User Management */}
        <section id="access" className="scroll-mt-20 border-t border-slate-200 bg-slate-50">
          <div className="max-w-[1280px] mx-auto px-6 py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              <div className="lg:col-span-6">
                <p className="text-xs font-medium text-slate-500 mb-2">04. Login & User Management</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900 mb-4" style={{ textWrap: 'balance' }}>
                  Granular roles, quotas, and verified accounts.
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed mb-6">
                  Administrators manage team roles (Admin, Engineer, Viewer), suspend or restore
                  accounts, assign per-user VPS quotas, and inspect global audit logs. All records
                  are protected by verified authentication and strict tenant-isolation rules.
                </p>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  disabled={authLoading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Users className="w-4 h-4" />
                  Sign in or register
                </button>
              </div>

              <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <img
                    src={AVATAR_LEAD}
                    alt="Arjun Mehta, Platform Lead"
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-full object-cover mb-4 border border-slate-200"
                  />
                  <p className="text-sm text-slate-700 leading-relaxed mb-4">
                    &ldquo;Having 64 GB RAM and 32 vCore nodes with instant sshx links eliminated our
                    VPN jump host during incident debugging.&rdquo;
                  </p>
                  <p className="text-sm font-semibold text-slate-900">Arjun Mehta</p>
                  <p className="text-xs text-slate-500">Platform Lead · FinStack India</p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <img
                    src={AVATAR_DEVOPS}
                    alt="Priya Nair, DevOps Engineer"
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-full object-cover mb-4 border border-slate-200"
                  />
                  <p className="text-sm text-slate-700 leading-relaxed mb-4">
                    &ldquo;We manage VPS quotas and deployment permissions per engineer right inside
                    one dashboard instead of juggling spreadsheets.&rdquo;
                  </p>
                  <p className="text-sm font-semibold text-slate-900">Priya Nair</p>
                  <p className="text-xs text-slate-500">Staff DevOps · Meridian Data</p>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-[1280px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>Rackline Cloud · Dedicated VPS Infrastructure</span>
          <span>64 GB RAM · 32 vCore · 500 GB NVMe · Built-in sshx</span>
        </div>
      </footer>
    </div>
  );
}
