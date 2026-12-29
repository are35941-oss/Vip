import { useCallback, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  sendEmailVerification,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  LayoutDashboard,
  LogOut,
  MailCheck,
  Menu,
  RefreshCw,
  Rocket,
  Server,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import { auth, googleProvider, testConnection } from './lib/firebase';
import {
  adminUpdateUser,
  closeSshxSession,
  createDeployment,
  createSshxSession,
  deleteVpsInstance,
  ensureUserProfile,
  finalizeDeploymentStatus,
  listAuditLogs,
  listDeployments,
  listSshxSessions,
  listUsersForAdmin,
  listVpsInstances,
  provisionVpsInstance,
  rollbackDeployment,
  toggleVpsAutoBackups,
  updateOwnProfile,
  updateSshxShareMode,
  updateVpsPowerState,
} from './lib/db';
import {
  AuditLogEntry,
  DeploymentRecord,
  DeployStack,
  DeployStatus,
  OsImage,
  SshxAccessMode,
  SshxSession,
  STACK_LABELS,
  UserProfile,
  UserRole,
  UserStatus,
  VpsInstance,
  VpsRegion,
  VpsStatus,
} from './lib/types';
import { generateCommitSha } from './lib/validation';
import { syncDeploymentToWorkspace } from './lib/cliApi';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthModal, type AuthModalMode } from './components/AuthModal';
import { LandingPage } from './components/LandingPage';
import { OverviewView } from './components/OverviewView';
import { VpsManagerView } from './components/VpsManagerView';
import { SshxTerminalView } from './components/SshxTerminalView';
import { DeploymentsView } from './components/DeploymentsView';
import { UsersAdminView } from './components/UsersAdminView';
import { SharedSshxPage } from './components/SharedSshxPage';

type TabKey = 'overview' | 'vps' | 'sshx' | 'deployments' | 'users';

const NAV_ITEMS: { key: TabKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'vps', label: 'VPS Instances', icon: Server },
  { key: 'sshx', label: 'sshx Terminal', icon: Terminal },
  { key: 'deployments', label: 'Deployments', icon: Rocket },
  { key: 'users', label: 'Users & Access', icon: Users },
];

export default function App() {
  const [sharedToken, setSharedToken] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('sshx');
    return token && /^[a-zA-Z0-9_-]{10,64}$/.test(token) ? token : null;
  });
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [verificationMsg, setVerificationMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showVpsModal, setShowVpsModal] = useState(false);
  const [showDeployModal, setShowDeployModal] = useState(false);
  const [selectedVpsId, setSelectedVpsId] = useState<string | null>(null);

  const [vpsList, setVpsList] = useState<VpsInstance[]>([]);
  const [deployments, setDeployments] = useState<DeploymentRecord[]>([]);
  const [sshxSessions, setSshxSessions] = useState<SshxSession[]>([]);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'error' } | null>(null);

  const notify = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message, tone });
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 3600);
  }, []);

  const refreshWorkspace = useCallback(
    async (uid: string, adminFlag: boolean) => {
      setDataLoading(true);
      try {
        const [vps, deps, sessions, logs, allUsers] = await Promise.all([
          listVpsInstances(uid, adminFlag),
          listDeployments(uid, adminFlag),
          listSshxSessions(uid, adminFlag),
          listAuditLogs(uid, adminFlag),
          adminFlag ? listUsersForAdmin() : Promise.resolve([]),
        ]);
        setVpsList(vps);
        setDeployments(deps);
        setSshxSessions(sessions);
        setAuditLogs(logs);
        setUsersList(allUsers);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to sync workspace data.', 'error');
      } finally {
        setDataLoading(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setIsAdmin(false);
        setVpsList([]);
        setDeployments([]);
        setSshxSessions([]);
        setUsersList([]);
        setAuditLogs([]);
        setVerificationMsg(null);
        setAuthReady(true);
        return;
      }

      if (!user.emailVerified) {
        setProfile(null);
        setIsAdmin(false);
        setAuthReady(true);
        return;
      }

      try {
        const res = await ensureUserProfile(user);
        setProfile(res.profile);
        setIsAdmin(res.isAdmin);
        await refreshWorkspace(user.uid, res.isAdmin);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed to load user profile.');
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, [refreshWorkspace]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeTab]);

  useEffect(() => {
    const locked = mobileMenuOpen || showVpsModal || showDeployModal || authModalOpen;
    document.body.style.overflow = locked ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileMenuOpen, showVpsModal, showDeployModal, authModalOpen]);

  const handleSignIn = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      setAuthModalOpen(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in was canceled or blocked.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRefreshVerification = useCallback(
    async (silent = false) => {
      const current = auth.currentUser;
      if (!current) return;
      if (!silent) {
        setVerifyingEmail(true);
        setVerificationMsg(null);
      }
      try {
        await current.reload();
        await current.getIdToken(true);
        const updated = auth.currentUser;
        if (updated && updated.emailVerified) {
          setFirebaseUser(updated);
          const res = await ensureUserProfile(updated);
          setProfile(res.profile);
          setIsAdmin(res.isAdmin);
          await refreshWorkspace(updated.uid, res.isAdmin);
        } else if (!silent) {
          setVerificationMsg(
            'Email is not verified yet. Open the verification link sent to your inbox, then click Continue again.',
          );
        }
      } catch (err) {
        if (!silent) {
          setVerificationMsg(err instanceof Error ? err.message : 'Unable to check verification status.');
        }
      } finally {
        if (!silent) setVerifyingEmail(false);
      }
    },
    [refreshWorkspace],
  );

  useEffect(() => {
    if (!firebaseUser || firebaseUser.emailVerified) return;
    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        void handleRefreshVerification(true);
      }
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [firebaseUser, handleRefreshVerification]);

  const handleResendVerification = async () => {
    const current = auth.currentUser;
    if (!current) return;
    setResendingEmail(true);
    setVerificationMsg(null);
    try {
      await sendEmailVerification(current);
      setVerificationMsg(`Verification email re-sent to ${current.email}. Check your inbox and spam folder.`);
    } catch (err) {
      setVerificationMsg(err instanceof Error ? err.message : 'Please wait a moment before resending.');
    } finally {
      setResendingEmail(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setActiveTab('overview');
  };

  const canWrite = Boolean(
    profile &&
      profile.status === UserStatus.ACTIVE &&
      profile.role !== UserRole.VIEWER,
  );

  const actor = firebaseUser
    ? { uid: firebaseUser.uid, email: firebaseUser.email || 'user@rackline.cloud' }
    : null;

  const handleProvisionVps = async (params: {
    hostname: string;
    region: VpsRegion;
    osImage: OsImage;
    autoBackups: boolean;
    sshxEnabled: boolean;
  }) => {
    if (!actor) return;
    await provisionVpsInstance(actor, params);
    await refreshWorkspace(actor.uid, isAdmin);
    notify(`Provisioned ${params.hostname} (64 GB RAM · 32 vCore · 500 GB NVMe)`);
  };

  const handlePowerChange = async (vps: VpsInstance, nextStatus: VpsStatus) => {
    if (!actor) return;
    await updateVpsPowerState(actor, vps, nextStatus);
    await refreshWorkspace(actor.uid, isAdmin);
    notify(`${vps.hostname} state updated to ${nextStatus}`);
  };

  const handleToggleBackups = async (vps: VpsInstance) => {
    if (!actor) return;
    await toggleVpsAutoBackups(vps.id, !vps.autoBackups);
    await refreshWorkspace(actor.uid, isAdmin);
    notify(`Daily backups ${!vps.autoBackups ? 'enabled' : 'disabled'} for ${vps.hostname}`);
  };

  const handleDeleteVps = async (vps: VpsInstance) => {
    if (!actor) return;
    await deleteVpsInstance(vps.id);
    await refreshWorkspace(actor.uid, isAdmin);
    notify(`Removed record ${vps.hostname}`);
  };

  const handleOpenSshxSession = async (vps: VpsInstance, mode: SshxAccessMode) => {
    if (!actor) throw new Error('Not signed in');
    const session = await createSshxSession(actor, vps, mode);
    await refreshWorkspace(actor.uid, isAdmin);
    return session;
  };

  const handleUpdateShareMode = async (
    session: SshxSession,
    mode: SshxAccessMode,
    rotateToken = false,
  ) => {
    if (!actor) throw new Error('Not signed in');
    const token = await updateSshxShareMode(actor, session, mode, rotateToken);
    await refreshWorkspace(actor.uid, isAdmin);
    notify(rotateToken ? 'Rotated sshx share token' : `Switched sshx mode to ${mode}`);
    return token;
  };

  const handleCloseSshxSession = async (session: SshxSession) => {
    if (!actor) return;
    await closeSshxSession(actor, session);
    await refreshWorkspace(actor.uid, isAdmin);
    notify('Closed sshx session');
  };

  const runRealDeploymentSync = useCallback(
    async (dep: DeploymentRecord, vps: VpsInstance | undefined, vpsHostname: string) => {
      if (!actor) return;
      const startedAt = Date.now();
      const buildCmd = STACK_LABELS[dep.stack]?.buildCmd || 'docker compose build';
      try {
        const synced = await syncDeploymentToWorkspace({
          vpsId: dep.vpsId,
          vpsHostname,
          region: vps?.region || 'ap-south-1',
          osImage: vps?.osImage || 'ubuntu-24.04-lts',
          appName: dep.appName,
          repoUrl: dep.repoUrl,
          branch: dep.branch,
          stack: dep.stack,
          domain: dep.domain,
          port: dep.port,
          envKeys: dep.envKeys,
          commitSha: dep.commitSha,
          cloneRepo: true,
        });
        const duration = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        const logs = [
          `[workspace] Prepared real directory ${synced.appDirRel}`,
          `[files] Wrote: ${synced.filesWritten.join(', ')}`,
          synced.cloneResult
            ? `[git] ${synced.cloneResult.cloned ? 'Cloned' : 'Skipped'}: ${synced.cloneResult.message}`
            : `[git] Manifest sync complete (set ENABLE_FULL_SHELL=true on Railway to auto-clone repo)`,
          `[target] Logical node ${vpsHostname} (branch '${dep.branch}' @ ${dep.commitSha.slice(0, 7)})`,
          `[preset] ${buildCmd}`,
          `[env] Declared ${dep.envKeys.length} key(s) in .env.example`,
          `[done] Synced in ${duration}s — inspect via 'ls apps/${dep.appName}' in sshx`,
        ].join('\n');
        await finalizeDeploymentStatus(dep.id, DeployStatus.DEPLOYED, duration, logs);
        await refreshWorkspace(actor.uid, isAdmin);
        notify(`Synced ${dep.appName} manifests to ${synced.appDirRel}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Workspace manifest sync failed.';
        await finalizeDeploymentStatus(dep.id, DeployStatus.FAILED, 1, `[error] ${msg}`);
        await refreshWorkspace(actor.uid, isAdmin);
        notify(msg, 'error');
      }
    },
    [actor, isAdmin, notify, refreshWorkspace],
  );

  const handleTriggerDeploy = async (params: {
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
  }) => {
    if (!actor) return;
    const dep = await createDeployment(actor, params);
    await refreshWorkspace(actor.uid, isAdmin);
    notify(`Syncing ${params.appName} manifests to ${params.vpsHostname}...`);
    const vpsObj = vpsList.find((v) => v.id === params.vpsId);
    await runRealDeploymentSync(dep, vpsObj, params.vpsHostname);
  };

  const handleRedeploy = async (dep: DeploymentRecord) => {
    if (!actor) return;
    const nextSha = generateCommitSha();
    await finalizeDeploymentStatus(
      dep.id,
      DeployStatus.BUILDING,
      0,
      `[redeploy] Re-syncing ${dep.appName} @ ${nextSha.slice(0, 7)}...`,
      nextSha,
    );
    await refreshWorkspace(actor.uid, isAdmin);
    const vpsObj = vpsList.find((v) => v.id === dep.vpsId);
    await runRealDeploymentSync({ ...dep, commitSha: nextSha }, vpsObj, vpsObj?.hostname || dep.vpsId);
  };

  const handleRollback = async (dep: DeploymentRecord) => {
    if (!actor) return;
    await rollbackDeployment(actor, dep);
    await refreshWorkspace(actor.uid, isAdmin);
    notify(`Rolled back ${dep.appName}`);
  };

  const handleUpdateOwnProfile = async (updates: { displayName: string; team: string }) => {
    if (!actor || !profile) return;
    await updateOwnProfile(actor.uid, updates);
    setProfile({ ...profile, displayName: updates.displayName, team: updates.team });
    if (isAdmin) await refreshWorkspace(actor.uid, isAdmin);
    notify('Profile updated');
  };

  const handleAdminUpdateUser = async (
    target: UserProfile,
    changes: { role?: UserRole; status?: UserStatus; vpsQuota?: number },
  ) => {
    if (!actor) return;
    await adminUpdateUser(actor, target, changes);
    await refreshWorkspace(actor.uid, isAdmin);
    notify(`Updated access settings for ${target.email}`);
  };

  if (sharedToken) {
    return (
      <ErrorBoundary>
        <SharedSshxPage
          shareToken={sharedToken}
          onExit={() => {
            window.history.replaceState({}, '', window.location.pathname);
            setSharedToken(null);
          }}
        />
      </ErrorBoundary>
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-500 font-medium">Loading Rackline Cloud...</p>
      </div>
    );
  }

  if (firebaseUser && !firebaseUser.emailVerified) {
    return (
      <ErrorBoundary>
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-7 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
                <MailCheck className="w-5 h-5 text-blue-600" />
              </div>
              <div>
                <h1 className="font-display text-xl font-bold text-slate-900">Verify your email address</h1>
                <p className="text-xs text-slate-500 mt-1">
                  Account protection &amp; Firestore tenant rules require email verification.
                </p>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed space-y-1.5">
              <p>
                We sent a verification link to{' '}
                <strong className="font-mono text-slate-900">{firebaseUser.email}</strong>.
              </p>
              <p className="text-slate-500">
                Open the link in your inbox (or spam folder), then click Continue below to unlock your 64 GB / 32 vCore workspace.
              </p>
            </div>

            {verificationMsg && (
              <p className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2.5 leading-relaxed">
                {verificationMsg}
              </p>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => void handleRefreshVerification(false)}
                disabled={verifyingEmail}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${verifyingEmail ? 'animate-spin' : ''}`} />
                {verifyingEmail ? 'Checking status...' : "I've verified my email — Continue"}
              </button>

              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resendingEmail}
                className="w-full py-2.5 px-4 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors"
              >
                {resendingEmail ? 'Sending...' : 'Resend verification email'}
              </button>

              <button
                type="button"
                onClick={handleSignOut}
                className="w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                Sign out / Use another account
              </button>
            </div>
          </div>
        </div>
      </ErrorBoundary>
    );
  }

  if (!firebaseUser || !profile) {
    return (
      <ErrorBoundary>
        <LandingPage
          onOpenAuth={(mode) => {
            setAuthError(null);
            setAuthModalMode(mode);
            setAuthModalOpen(true);
          }}
          onGoogleSignIn={handleSignIn}
          authLoading={authLoading}
          authError={authError}
        />
        <AuthModal
          open={authModalOpen}
          initialMode={authModalMode}
          onClose={() => setAuthModalOpen(false)}
          onGoogleSignIn={handleSignIn}
          googleLoading={authLoading}
          externalError={authError}
          onVerificationNotice={(msg) => setVerificationMsg(msg)}
        />
      </ErrorBoundary>
    );
  }

  const currentTabLabel = NAV_ITEMS.find((i) => i.key === activeTab)?.label || 'Overview';

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 text-slate-900 flex overflow-x-clip">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 bg-white border-r border-slate-200 flex-col sticky top-0 h-screen overflow-y-auto">
          <div className="h-16 px-6 flex items-center border-b border-slate-200">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              Rackline Cloud
            </span>
          </div>

          <nav className="flex-1 p-4 space-y-1">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 text-blue-700'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-200 space-y-3">
            <div className="px-2">
              <p className="text-sm font-medium text-slate-900 truncate">{profile.displayName}</p>
              <p className="text-xs font-mono text-slate-500 truncate">{profile.email}</p>
              <p className="text-xs text-slate-500 capitalize mt-0.5">
                {profile.role} · Quota {profile.vpsQuota}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-950/40" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-64 max-w-[80vw] bg-white h-full border-r border-slate-200 flex flex-col z-10">
              <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
                <span className="font-display text-base font-bold text-slate-900">Rackline Cloud</span>
                <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-slate-500">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-4 space-y-1">
                {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setActiveTab(key);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      activeTab === key
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {label}
                  </button>
                ))}
              </nav>
              <div className="p-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <p className="text-sm text-slate-500 truncate">
                Console <span className="mx-1.5 text-slate-300">/</span>{' '}
                <span className="font-medium text-slate-900">{currentTabLabel}</span>
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {profile.status === UserStatus.SUSPENDED && (
                <span className="text-xs font-semibold text-red-700">Account suspended</span>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveTab('vps');
                  setShowVpsModal(true);
                }}
                disabled={!canWrite}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap"
              >
                Provision R-64
              </button>
            </div>
          </header>

          <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-8 py-8">
            {dataLoading && vpsList.length === 0 ? (
              <div className="space-y-4">
                <div className="h-8 w-56 bg-slate-200/70 rounded animate-pulse" />
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[1, 2, 3, 4].map((k) => (
                    <div key={k} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
                  ))}
                </div>
              </div>
            ) : (
              <>
                {activeTab === 'overview' && (
                  <OverviewView
                    vpsList={vpsList}
                    deployments={deployments}
                    auditLogs={auditLogs}
                    onProvisionOpen={() => {
                      setActiveTab('vps');
                      setShowVpsModal(true);
                    }}
                    onOpenSshx={(id) => {
                      setSelectedVpsId(id);
                      setActiveTab('sshx');
                    }}
                    onNavigate={(tab) => setActiveTab(tab)}
                  />
                )}

                {activeTab === 'vps' && (
                  <VpsManagerView
                    vpsList={vpsList}
                    quota={profile.vpsQuota}
                    canWrite={canWrite}
                    onProvision={handleProvisionVps}
                    onPowerChange={handlePowerChange}
                    onToggleBackups={handleToggleBackups}
                    onDelete={handleDeleteVps}
                    onOpenSshx={(id) => {
                      setSelectedVpsId(id);
                      setActiveTab('sshx');
                    }}
                    onOpenDeployForVps={(id) => {
                      setSelectedVpsId(id);
                      setActiveTab('deployments');
                      setShowDeployModal(true);
                    }}
                    showCreateModal={showVpsModal}
                    setShowCreateModal={setShowVpsModal}
                  />
                )}

                {activeTab === 'sshx' && (
                  <SshxTerminalView
                    uid={firebaseUser.uid}
                    vpsList={vpsList}
                    sessions={sshxSessions}
                    selectedVpsId={selectedVpsId}
                    canWrite={canWrite}
                    onSelectVps={setSelectedVpsId}
                    onOpenSession={handleOpenSshxSession}
                    onUpdateShareMode={handleUpdateShareMode}
                    onCloseSession={handleCloseSshxSession}
                    onProvisionShortcut={() => {
                      setActiveTab('vps');
                      setShowVpsModal(true);
                    }}
                    notify={notify}
                  />
                )}

                {activeTab === 'deployments' && (
                  <DeploymentsView
                    vpsList={vpsList}
                    deployments={deployments}
                    initialVpsId={selectedVpsId}
                    canWrite={canWrite}
                    showCreateModal={showDeployModal}
                    setShowCreateModal={setShowDeployModal}
                    onTriggerDeploy={handleTriggerDeploy}
                    onRedeploy={handleRedeploy}
                    onRollback={handleRollback}
                  />
                )}

                {activeTab === 'users' && (
                  <UsersAdminView
                    currentUser={profile}
                    isAdmin={isAdmin}
                    users={usersList}
                    auditLogs={auditLogs}
                    onUpdateOwnProfile={handleUpdateOwnProfile}
                    onAdminUpdateUser={handleAdminUpdateUser}
                  />
                )}
              </>
            )}
          </main>
        </div>

        {/* Transient Toast */}
        {toast && (
          <div
            role="status"
            className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg border text-sm font-medium max-w-sm ${
              toast.tone === 'error'
                ? 'bg-red-50 text-red-800 border-red-200'
                : 'bg-slate-900 text-white border-slate-800'
            }`}
          >
            {toast.message}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
