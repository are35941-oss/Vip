import { useState } from 'react';
import { Save, Shield, UserCheck, UserX } from 'lucide-react';
import { AuditLogEntry, UserProfile, UserRole, UserStatus } from '../lib/types';
import { formatRelativeTime } from '../lib/validation';

interface UsersAdminViewProps {
  currentUser: UserProfile;
  isAdmin: boolean;
  users: UserProfile[];
  auditLogs: AuditLogEntry[];
  onUpdateOwnProfile: (updates: { displayName: string; team: string }) => Promise<void>;
  onAdminUpdateUser: (
    target: UserProfile,
    changes: { role?: UserRole; status?: UserStatus; vpsQuota?: number },
  ) => Promise<void>;
}

export function UsersAdminView({
  currentUser,
  isAdmin,
  users,
  auditLogs,
  onUpdateOwnProfile,
  onAdminUpdateUser,
}: UsersAdminViewProps) {
  const [subTab, setSubTab] = useState<'profile' | 'directory' | 'audit'>(
    isAdmin ? 'directory' : 'profile',
  );
  const [displayName, setDisplayName] = useState(currentUser.displayName);
  const [team, setTeam] = useState(currentUser.team);
  const [savingProfile, setSavingProfile] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await onUpdateOwnProfile({ displayName, team });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAdminChange = async (
    target: UserProfile,
    changes: { role?: UserRole; status?: UserStatus; vpsQuota?: number },
  ) => {
    setBusyUid(target.uid);
    try {
      await onAdminUpdateUser(target, changes);
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Users & Access Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage account profile, role-based access control, VPS quotas, and audit logs
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setSubTab('directory')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'directory'
                  ? 'bg-white text-slate-900 border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Team directory ({users.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('profile')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'profile'
                ? 'bg-white text-slate-900 border border-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            My profile
          </button>
          <button
            type="button"
            onClick={() => setSubTab('audit')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'audit'
                ? 'bg-white text-slate-900 border border-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Audit log ({auditLogs.length})
          </button>
        </div>
      </div>

      {/* Directory Tab (Admins only) */}
      {subTab === 'directory' && isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-blue-600" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Registered accounts & RBAC permissions
              </h2>
            </div>
            <span className="text-xs text-slate-500">Admin controls synced immediately</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">User</th>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">VPS Quota</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {users.map((u) => {
                  const isSelf = u.uid === currentUser.uid;
                  const isBusy = busyUid === u.uid;
                  return (
                    <tr key={u.uid} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-3.5">
                        <p className="font-medium text-slate-900 whitespace-nowrap">
                          {u.displayName} {isSelf && <span className="text-xs text-slate-400">(you)</span>}
                        </p>
                        <p className="text-xs font-mono text-slate-500">{u.email}</p>
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">
                        {u.team || '—'}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <select
                          disabled={isBusy || isSelf}
                          value={u.role}
                          onChange={(e) => handleAdminChange(u, { role: e.target.value as UserRole })}
                          className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 rounded-md disabled:opacity-60"
                        >
                          <option value={UserRole.ADMIN}>Admin</option>
                          <option value={UserRole.ENGINEER}>Engineer</option>
                          <option value={UserRole.VIEWER}>Viewer</option>
                        </select>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <select
                          disabled={isBusy}
                          value={u.vpsQuota}
                          onChange={(e) => handleAdminChange(u, { vpsQuota: Number(e.target.value) })}
                          className="px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-md disabled:opacity-60"
                        >
                          {[1, 2, 3, 5, 10, 20].map((q) => (
                            <option key={q} value={q}>
                              {q} nodes ({q * 64}G)
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold capitalize ${
                            u.status === UserStatus.ACTIVE ? 'text-green-700' : 'text-red-700'
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap">
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleAdminChange(u, {
                                status:
                                  u.status === UserStatus.ACTIVE
                                    ? UserStatus.SUSPENDED
                                    : UserStatus.ACTIVE,
                              })
                            }
                            className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md border transition-colors ${
                              u.status === UserStatus.ACTIVE
                                ? 'text-red-700 border-red-200 hover:bg-red-50'
                                : 'text-green-700 border-green-200 hover:bg-green-50'
                            }`}
                          >
                            {u.status === UserStatus.ACTIVE ? (
                              <>
                                <UserX className="w-3.5 h-3.5" />
                                Suspend
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3.5 h-3.5" />
                                Restore
                              </>
                            )}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Profile Tab */}
      {subTab === 'profile' && (
        <div className="max-w-2xl bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-4 pb-6 mb-6 border-b border-slate-100">
            {currentUser.photoURL ? (
              <img
                src={currentUser.photoURL}
                alt={currentUser.displayName}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-full object-cover border border-slate-200"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-slate-900 text-white font-display font-semibold flex items-center justify-center text-lg">
                {currentUser.displayName.charAt(0).toUpperCase()}
              </div>
            )}
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {currentUser.displayName}
              </h2>
              <p className="text-xs font-mono text-slate-500 mt-0.5">{currentUser.email}</p>
              <p className="text-xs text-slate-600 mt-1 capitalize">
                Role: <strong>{currentUser.role}</strong> · Status:{' '}
                <strong className={currentUser.status === UserStatus.ACTIVE ? 'text-green-700' : 'text-red-700'}>
                  {currentUser.status}
                </strong>{' '}
                · VPS Quota: <strong className="font-mono tabular-nums">{currentUser.vpsQuota}</strong> nodes
              </p>
            </div>
          </div>

          <form onSubmit={handleProfileSave} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Display Name</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                maxLength={80}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Team / Department</label>
              <input
                type="text"
                value={team}
                onChange={(e) => setTeam(e.target.value)}
                maxLength={60}
                placeholder="Platform Engineering"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30"
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={savingProfile || currentUser.status !== UserStatus.ACTIVE}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
              >
                <Save className="w-4 h-4" />
                {savingProfile ? 'Saving...' : 'Save profile'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Audit Log Tab */}
      {subTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Immutable operational audit trail
            </h2>
          </div>

          {auditLogs.length === 0 ? (
            <p className="p-8 text-sm text-slate-500 text-center">No audit events recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Action</th>
                    <th className="px-4 py-3">Summary</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-6 py-3 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="px-4 py-3 text-slate-800">{log.summary}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                        {log.actorEmail}
                      </td>
                      <td className="px-6 py-3 text-xs font-mono text-slate-500 text-right whitespace-nowrap tabular-nums">
                        {formatRelativeTime(log.createdAt?.toDate())}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
