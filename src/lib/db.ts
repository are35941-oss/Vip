import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  AuditAction,
  AuditLogEntry,
  AuditTargetType,
  BLUEPRINT_LIMITS,
  DeploymentRecord,
  DeployStack,
  DeployStatus,
  FLAGSHIP_VPS_SPEC,
  OsImage,
  SshxAccessMode,
  SshxCommandEntry,
  SshxSession,
  SshxStatus,
  UserProfile,
  UserRole,
  UserStatus,
  VpsInstance,
  VpsRegion,
  VpsStatus,
} from './types';
import {
  generateCommitSha,
  generateIpv4,
  generateIpv6,
  generateRecordId,
  generateShareToken,
  generateSshFingerprint,
  truncate,
} from './validation';

export async function logAuditEvent(
  actor: { uid: string; email: string },
  action: AuditAction,
  targetType: AuditTargetType,
  targetId: string,
  summary: string,
): Promise<void> {
  const id = generateRecordId('log');
  const path = `audit_logs/${id}`;
  try {
    await setDoc(doc(db, 'audit_logs', id), {
      id,
      actorId: actor.uid,
      actorEmail: truncate(actor.email, 160),
      action,
      targetType,
      targetId: truncate(targetId, BLUEPRINT_LIMITS.idMax),
      summary: truncate(summary, BLUEPRINT_LIMITS.summaryMax),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function checkIsAdmin(user: User): Promise<boolean> {
  if (user.emailVerified && user.email === BOOTSTRAPPED_ADMIN_EMAIL) {
    return true;
  }
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function ensureUserProfile(user: User): Promise<{ profile: UserProfile; isAdmin: boolean }> {
  const path = `users/${user.uid}`;
  const isBootstrapped = Boolean(user.emailVerified && user.email === BOOTSTRAPPED_ADMIN_EMAIL);

  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as UserProfile;
      const adminFlag = isBootstrapped || (await checkIsAdmin(user));
      return { profile: data, isAdmin: adminFlag };
    }

    const email = user.email || 'user@rackline.cloud';
    const newProfile: Record<string, unknown> = {
      uid: user.uid,
      displayName: truncate(user.displayName || email.split('@')[0] || 'Engineer', BLUEPRINT_LIMITS.displayNameMax),
      email: truncate(email, 160),
      photoURL: truncate(user.photoURL || '', 500),
      role: isBootstrapped ? UserRole.ADMIN : UserRole.ENGINEER,
      status: UserStatus.ACTIVE,
      team: isBootstrapped ? 'Platform Core' : 'Engineering',
      vpsQuota: isBootstrapped ? 10 : 2,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, newProfile);
    const freshSnap = await getDoc(ref);
    return {
      profile: (freshSnap.data() as UserProfile) || {
        uid: user.uid,
        displayName: String(newProfile.displayName),
        email,
        photoURL: String(newProfile.photoURL),
        role: newProfile.role as UserRole,
        status: UserStatus.ACTIVE,
        team: String(newProfile.team),
        vpsQuota: Number(newProfile.vpsQuota),
      },
      isAdmin: isBootstrapped,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateOwnProfile(
  uid: string,
  updates: { displayName: string; team: string },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: truncate(updates.displayName.trim() || 'Engineer', BLUEPRINT_LIMITS.displayNameMax),
      team: truncate(updates.team.trim(), BLUEPRINT_LIMITS.teamMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listUsersForAdmin(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminUpdateUser(
  actor: { uid: string; email: string },
  target: UserProfile,
  changes: { role?: UserRole; status?: UserStatus; vpsQuota?: number; team?: string },
): Promise<void> {
  const path = `users/${target.uid}`;
  try {
    const batch = writeBatch(db);
    const userRef = doc(db, 'users', target.uid);
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (changes.role !== undefined) payload.role = changes.role;
    if (changes.status !== undefined) payload.status = changes.status;
    if (changes.vpsQuota !== undefined) payload.vpsQuota = Math.min(20, Math.max(1, Math.round(changes.vpsQuota)));
    if (changes.team !== undefined) payload.team = truncate(changes.team, BLUEPRINT_LIMITS.teamMax);
    batch.update(userRef, payload);

    if (changes.role === UserRole.ADMIN && target.role !== UserRole.ADMIN) {
      batch.set(doc(db, 'admins', target.uid), {
        uid: target.uid,
        email: target.email,
        grantedBy: actor.uid,
        createdAt: serverTimestamp(),
      });
    } else if (changes.role && changes.role !== UserRole.ADMIN && target.role === UserRole.ADMIN && target.uid !== actor.uid) {
      batch.delete(doc(db, 'admins', target.uid));
    }

    await batch.commit();

    if (changes.role !== undefined) {
      await logAuditEvent(actor, 'user_role_update', 'user', target.uid, `Updated ${target.email} role to ${changes.role}`);
    } else if (changes.status !== undefined) {
      await logAuditEvent(actor, 'user_status_update', 'user', target.uid, `Set ${target.email} account status to ${changes.status}`);
    } else if (changes.vpsQuota !== undefined) {
      await logAuditEvent(actor, 'user_quota_update', 'user', target.uid, `Updated ${target.email} VPS quota to ${payload.vpsQuota}`);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listVpsInstances(uid: string, isAdmin: boolean): Promise<VpsInstance[]> {
  const path = 'vps_instances';
  try {
    const q = isAdmin
      ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(50))
      : query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as VpsInstance);
    return items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function provisionVpsInstance(
  actor: { uid: string; email: string },
  params: {
    hostname: string;
    region: VpsRegion;
    osImage: OsImage;
    autoBackups: boolean;
    sshxEnabled: boolean;
  },
): Promise<VpsInstance> {
  const id = generateRecordId('vps');
  const hostname = params.hostname.trim().toLowerCase();
  const ipv4 = generateIpv4(`${id}-${hostname}`);
  const ipv6 = generateIpv6(`${id}-${hostname}`);
  const sshKeyFingerprint = generateSshFingerprint(`${actor.uid}-${hostname}`);

  const docData: Record<string, unknown> = {
    id,
    ownerId: actor.uid,
    ownerEmail: truncate(actor.email, 160),
    hostname,
    region: params.region,
    osImage: params.osImage,
    ramGb: FLAGSHIP_VPS_SPEC.ramGb,
    vCores: FLAGSHIP_VPS_SPEC.vCores,
    diskGb: FLAGSHIP_VPS_SPEC.diskGb,
    ipv4,
    ipv6,
    status: VpsStatus.RUNNING,
    sshxEnabled: params.sshxEnabled,
    sshxSessionId: '',
    sshxReadOnly: false,
    sshKeyFingerprint,
    cpuUsagePct: 4.8,
    ramUsedGb: 3.4,
    diskUsedGb: 18.2,
    autoBackups: params.autoBackups,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const path = `vps_instances/${id}`;
  try {
    await setDoc(doc(db, 'vps_instances', id), docData);
    await logAuditEvent(
      actor,
      'vps_create',
      'vps',
      id,
      `Provisioned 64 GB / 32 vCore / 500 GB node ${hostname} (${params.region})`,
    );
    const snap = await getDoc(doc(db, 'vps_instances', id));
    return snap.data() as VpsInstance;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateVpsPowerState(
  actor: { uid: string; email: string },
  vps: VpsInstance,
  nextStatus: VpsStatus,
): Promise<void> {
  const path = `vps_instances/${vps.id}`;
  const metrics =
    nextStatus === VpsStatus.RUNNING
      ? { cpuUsagePct: 6.4, ramUsedGb: Math.max(3.2, vps.ramUsedGb), diskUsedGb: vps.diskUsedGb }
      : { cpuUsagePct: 0, ramUsedGb: 0, diskUsedGb: vps.diskUsedGb };

  try {
    await updateDoc(doc(db, 'vps_instances', vps.id), {
      status: nextStatus,
      ...metrics,
      updatedAt: serverTimestamp(),
    });
    const actionMap: Partial<Record<VpsStatus, AuditAction>> = {
      [VpsStatus.RUNNING]: 'vps_start',
      [VpsStatus.STOPPED]: 'vps_stop',
      [VpsStatus.RESTARTING]: 'vps_restart',
      [VpsStatus.TERMINATED]: 'vps_terminate',
    };
    const action = actionMap[nextStatus];
    if (action) {
      await logAuditEvent(actor, action, 'vps', vps.id, `Changed ${vps.hostname} state to ${nextStatus}`);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleVpsAutoBackups(vpsId: string, autoBackups: boolean): Promise<void> {
  const path = `vps_instances/${vpsId}`;
  try {
    await updateDoc(doc(db, 'vps_instances', vpsId), {
      autoBackups,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVpsInstance(vpsId: string): Promise<void> {
  const path = `vps_instances/${vpsId}`;
  try {
    await deleteDoc(doc(db, 'vps_instances', vpsId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listDeployments(uid: string, isAdmin: boolean): Promise<DeploymentRecord[]> {
  const path = 'deployments';
  try {
    const q = isAdmin
      ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(50))
      : query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as DeploymentRecord);
    return items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createDeployment(
  actor: { uid: string; email: string },
  params: {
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
  },
): Promise<DeploymentRecord> {
  const id = generateRecordId('dep');
  const commitSha = generateCommitSha();
  const path = `deployments/${id}`;

  const data = {
    id,
    vpsId: params.vpsId,
    ownerId: actor.uid,
    appName: truncate(params.appName.trim(), BLUEPRINT_LIMITS.appNameMax),
    repoUrl: truncate(params.repoUrl.trim(), BLUEPRINT_LIMITS.repoUrlMax),
    branch: truncate(params.branch.trim(), BLUEPRINT_LIMITS.branchMax),
    stack: params.stack,
    domain: truncate(params.domain.trim(), BLUEPRINT_LIMITS.domainMax),
    port: Math.min(65535, Math.max(1, Math.round(params.port))),
    envKeys: params.envKeys.slice(0, BLUEPRINT_LIMITS.envKeysMax),
    status: DeployStatus.BUILDING,
    commitSha,
    buildDurationSec: 0,
    logSummary: `[queue] Target node ${params.vpsHostname} (64 GB RAM · 32 vCore)\n[git] Fetching ${params.branch} @ ${commitSha.slice(0, 7)}...`,
    autoDeployOnPush: params.autoDeployOnPush,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'deployments', id), data);
    await logAuditEvent(
      actor,
      'deploy_trigger',
      'deployment',
      id,
      `Triggered ${params.stack} deploy for ${params.appName} on ${params.vpsHostname}`,
    );
    const snap = await getDoc(doc(db, 'deployments', id));
    return snap.data() as DeploymentRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function finalizeDeploymentStatus(
  deployId: string,
  status: DeployStatus,
  buildDurationSec: number,
  logSummary: string,
  commitSha?: string,
): Promise<void> {
  const path = `deployments/${deployId}`;
  const payload: Record<string, unknown> = {
    status,
    buildDurationSec,
    logSummary: truncate(logSummary, BLUEPRINT_LIMITS.logSummaryMax),
    updatedAt: serverTimestamp(),
  };
  if (commitSha) payload.commitSha = commitSha;
  try {
    await updateDoc(doc(db, 'deployments', deployId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function rollbackDeployment(
  actor: { uid: string; email: string },
  dep: DeploymentRecord,
): Promise<void> {
  const path = `deployments/${dep.id}`;
  try {
    await updateDoc(doc(db, 'deployments', dep.id), {
      status: DeployStatus.ROLLED_BACK,
      buildDurationSec: 4,
      logSummary: truncate(
        `${dep.logSummary}\n[rollback] Switched reverse proxy back to previous verified release.`,
        BLUEPRINT_LIMITS.logSummaryMax,
      ),
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(actor, 'deploy_rollback', 'deployment', dep.id, `Rolled back deployment ${dep.appName}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listSshxSessions(uid: string, isAdmin: boolean): Promise<SshxSession[]> {
  const path = 'sshx_sessions';
  try {
    const q = isAdmin
      ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(40))
      : query(collection(db, path), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as SshxSession);
    return items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createSshxSession(
  actor: { uid: string; email: string },
  vps: VpsInstance,
  accessMode: SshxAccessMode,
): Promise<SshxSession> {
  const id = generateRecordId('shx');
  const shareToken = generateShareToken();
  const path = `sshx_sessions/${id}`;
  try {
    await setDoc(doc(db, 'sshx_sessions', id), {
      id,
      vpsId: vps.id,
      ownerId: actor.uid,
      title: truncate(`${vps.hostname} terminal`, BLUEPRINT_LIMITS.titleMax),
      shareToken,
      accessMode,
      status: SshxStatus.ACTIVE,
      workingDir: '/root',
      commandCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'vps_instances', vps.id), {
      sshxEnabled: true,
      sshxSessionId: id,
      sshxReadOnly: accessMode === SshxAccessMode.READ_ONLY,
      updatedAt: serverTimestamp(),
    });

    await logAuditEvent(actor, 'sshx_open', 'sshx', id, `Opened sshx session (${accessMode}) on ${vps.hostname}`);
    const snap = await getDoc(doc(db, 'sshx_sessions', id));
    return snap.data() as SshxSession;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSshxShareMode(
  actor: { uid: string; email: string },
  session: SshxSession,
  accessMode: SshxAccessMode,
  rotateToken = false,
): Promise<string> {
  const nextToken = rotateToken ? generateShareToken() : session.shareToken;
  const path = `sshx_sessions/${session.id}`;
  try {
    await updateDoc(doc(db, 'sshx_sessions', session.id), {
      accessMode,
      shareToken: nextToken,
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(actor, 'sshx_share', 'sshx', session.id, `Set sshx session mode to ${accessMode}`);
    return nextToken;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function closeSshxSession(
  actor: { uid: string; email: string },
  session: SshxSession,
): Promise<void> {
  const path = `sshx_sessions/${session.id}`;
  try {
    await updateDoc(doc(db, 'sshx_sessions', session.id), {
      status: SshxStatus.CLOSED,
      updatedAt: serverTimestamp(),
    });
    await logAuditEvent(actor, 'sshx_close', 'sshx', session.id, `Closed sshx session ${session.title}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listSshxCommands(sessionId: string): Promise<SshxCommandEntry[]> {
  const path = `sshx_sessions/${sessionId}/commands`;
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'asc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as SshxCommandEntry);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordSshxCommand(
  ownerId: string,
  session: SshxSession,
  command: string,
  output: string,
  exitCode: number,
  nextWorkingDir: string,
  nextCount: number,
): Promise<SshxCommandEntry> {
  const cmdId = generateRecordId('cmd');
  const path = `sshx_sessions/${session.id}/commands/${cmdId}`;
  try {
    await setDoc(doc(db, 'sshx_sessions', session.id, 'commands', cmdId), {
      cmdId,
      sessionId: session.id,
      ownerId,
      command: truncate(command, BLUEPRINT_LIMITS.cmdMax),
      output: truncate(output, BLUEPRINT_LIMITS.outputMax),
      exitCode: Math.max(0, Math.min(255, Math.round(exitCode))),
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'sshx_sessions', session.id), {
      workingDir: truncate(nextWorkingDir, 200),
      commandCount: Math.min(10000, nextCount),
      updatedAt: serverTimestamp(),
    });
    return {
      cmdId,
      sessionId: session.id,
      ownerId,
      command: truncate(command, BLUEPRINT_LIMITS.cmdMax),
      output: truncate(output, BLUEPRINT_LIMITS.outputMax),
      exitCode,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listAuditLogs(uid: string, isAdmin: boolean): Promise<AuditLogEntry[]> {
  const path = 'audit_logs';
  try {
    const q = isAdmin
      ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(60))
      : query(collection(db, path), where('actorId', '==', uid), limit(60));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as AuditLogEntry);
    return items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
