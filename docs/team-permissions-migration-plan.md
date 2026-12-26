# Team Management & Permission Upgrade — Migration Plan

## Current state (inspected)
- Auth: Supabase Auth (`auth.users`) + app role in `user.app_metadata.role` (`super_admin` / `admin`) used by `lib/auth/roles.ts`.
- Org tenancy: `public.organizations`, `public.organization_members` (`role`: owner/admin/member), `public.organization_invitations`; active org resolved by `lib/crm/server-organization.ts`.
- Access control: module-level only (`MODULE_CATALOG` / `getUserAccess` in `lib/auth/roles.ts`); UI gating via auth context; most APIs enforce org membership + coarse role checks (owner/admin vs member) but not granular action/data-scope permissions.
- No permission tables, no audit log table.

## Goals (additive, no replacement)
- Keep existing Supabase login/session flow and existing role logic working.
- Preserve every existing user's current access.
- Add granular module/action permissions, data-scope rules, team management fields, and audit logging.

## Additive schema (migration `20261227000006_team_permissions_audit.sql`)
1. **Extend existing tables (nullable/defaulted only)**
   - `organization_members`: `department`, `manager_user_id`, `status` (active/inactive), `title`, `invited_at`, `joined_at`, `updated_at`.
   - `organization_invitations`: `department`, `manager_user_id`, `status` (pending/accepted/revoked/expired), `invited_by`, `revoked_at`, `accepted_at`, `expires_at`.
2. **New tables**
   - `permission_roles` (org-scoped role profiles; seeded defaults: Owner, Admin, Manager, Counselor, Staff).
   - `permission_role_grants` (role_id, module, action, scope).
   - `organization_member_permissions` (optional per-user overrides; module/action/scope/allow).
   - `crm_audit_logs` (org_id, actor_id, entity_type, entity_id, action, old_values jsonb, new_values jsonb, metadata jsonb, created_at) — append-only.
3. **RLS**
   - Members can read their org role/permission rows.
   - Only owner/admin (and later Manage Team permission) can mutate permissions/invitations/members.
   - Audit logs: insert by authenticated org members (server paths); select by owner/admin; no update/delete policies for authenticated users.

## Data/backfill plan (safe)
1. Deploy migration (additive). No drops/renames.
2. Backfill `organization_members.status='active'` where null; set `joined_at` from existing timestamps.
3. Seed default permission roles per organization.
4. Map existing memberships to defaults (no access loss):
   - `owner` / `admin` -> grants: `*` modules + `*` actions + `organization` scope (equivalent to current manage access).
   - `member` -> grants: current default module access (all CRM/team modules currently visible to admins in UI? keep conservative) with actions `view,create,edit,export,assign` on `assigned` scope for CRM modules; `view,create,edit` for tasks/meetings/attendance own/assigned scope; no `manage/delete/approve` unless explicitly granted. **Compatibility flag:** resolver falls back to existing role logic when no explicit grant rows exist for a user/org.
5. Preserve `super_admin` app_metadata behavior as global override (existing code path remains).

## Runtime rollout (no big-bang)
- Phase 1 (now): schema + plan + fallback resolver. Existing behavior unchanged.
- Phase 2: admin UI for team/roles/permissions; write grants; invitation accept/revoke/resend flows use new fields.
- Phase 3: API guards call `hasPermission(user, module, action, recordContext)`; fallback to legacy role checks when grants missing.
- Phase 4: data-scope enforcement in queries (own/assigned/team/org) using membership manager/team relations.
- Phase 5: enable strict mode per org after verification.

## Security/compatibility rules
- Never trust client permission checks; server/API/RLS enforce.
- Prevent self-permission escalation: users cannot update their own permission rows/role grants except super_admin/owner flow with server checks.
- Invitations: signed/tokenized, expiring, revocable, single-use; audit all invite actions.
- Audit logs append-only; no authenticated update/delete policy.
- Keep existing users/sessions: no auth provider changes, no password resets, no role rewrites except additive backfill.
