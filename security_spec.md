# Security Specification — Rackline Cloud

## 1. Data Invariants
1. **Strict PII Isolation**: `/users/{userId}` holds user `email` and account quota state. Only the owning user (`request.auth.uid == userId`) or a verified admin (`isAdmin()`) may `get` it; only `isAdmin()` may `list` `/users`.
2. **No Self-Assigned Privileges**: When a non-admin creates their own `/users/{userId}` document, `role` must be `'engineer'`, `status` must be `'active'`, and `vpsQuota` must equal `2`. Non-admins cannot mutate `role`, `status`, or `vpsQuota`.
3. **Trusted Admin Check**: `isAdmin()` checks `email_verified == true` for the bootstrapped runtime admin email (`are35941@gmail.com`) OR existence of `/admins/$(request.auth.uid)`. Custom claims are never assumed.
4. **Hardware Spec Integrity**: Every created VPS node must allocate exact dedicated resources (`ramGb == 64`, `vCores == 32`, `diskGb == 500`) and be owned by `request.auth.uid`.
5. **Relational Parent Existence**: Creating a `/deployments/{deployId}` or `/sshx_sessions/{sessionId}` requires verifying via `exists()` / `get()` that the referenced `vpsId` exists and belongs to `request.auth.uid` (or the caller is admin).
6. **Master Gate on Subcollections**: `/sshx_sessions/{sessionId}/commands/{cmdId}` reads its parent session document to verify ownership and that the session is still `active`.
7. **Terminal State Locking**: Once a VPS reaches `status == 'terminated'` or an sshx session reaches `status == 'closed'`, non-admins cannot perform further updates.
8. **Immutable Audit Trail**: `/audit_logs/{logId}` entries are append-only (`allow update, delete: if false;`) and must match `request.auth.uid` and `request.time`.

## 2. Dirty Dozen Payloads (Must All Return PERMISSION_DENIED)
1. **Privilege Escalation on Signup**: Non-admin creates `/users/u1` with `{ role: "admin", vpsQuota: 20 }`.
2. **Email Spoofing**: Unverified token (`email_verified: false`) with `email: "are35941@gmail.com"` attempts `list` on `/users`.
3. **Shadow Field Injection**: Owner updates `/vps_instances/v1` adding `{ isPaid: true }`.
4. **Owner Spoofing**: User A creates `/vps_instances/v2` with `ownerId: "userB"`.
5. **Orphan Deployment**: User creates `/deployments/d1` referencing non-existent `vpsId: "ghost-vps-99"`.
6. **Cross-Tenant Deployment**: User A creates `/deployments/d2` targeting User B's `vpsId`.
7. **Hardware Tampering**: User A creates `/vps_instances/v3` with `ramGb: 512, vCores: 128`.
8. **Closed Session Write**: User A writes command to `/sshx_sessions/closed1/commands/c1` where parent `status == 'closed'`.
9. **Path ID Poisoning**: User creates `/vps_instances/` with ID containing spaces/symbols or length > 128.
10. **Array Overflow / Type Poisoning**: User creates `/deployments/d3` with `envKeys` array of 25 elements or non-string first element.
11. **Timestamp Forgery**: User creates `/audit_logs/a1` with client-chosen past timestamp instead of `serverTimestamp()`.
12. **Audit Log Deletion**: Admin or user tries to `delete` or `update` `/audit_logs/a1`.
