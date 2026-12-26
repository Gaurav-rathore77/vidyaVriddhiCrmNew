import type { SupabaseClient } from "@supabase/supabase-js";
import { getAccessibleModules, type UserRole } from "@/lib/auth/roles";

export type PermissionAction = "view" | "create" | "edit" | "delete" | "export" | "approve" | "assign" | "manage";
export type PermissionScope = "own" | "assigned" | "team" | "organization";

type GrantRow = { module: string; action: string; scope: PermissionScope; allow?: boolean };

export async function hasPermission(input: {
  supabase: SupabaseClient;
  organizationId: string;
  userId: string;
  legacyRole?: UserRole | null;
  assignedModules?: string[] | null;
  module: string;
  action: PermissionAction;
}): Promise<boolean> {
  // Legacy fallback (preserves current behavior when no explicit grants are used)
  const legacy = getAccessibleModules(input.legacyRole ?? null, input.assignedModules ?? undefined);
  const legacyAllowed = (legacy as string[]).includes(input.module);

  // Try explicit per-user overrides first
  const { data: overrides, error: oErr } = await input.supabase
    .from("organization_member_permissions")
    .select("module,action,scope,allow")
    .eq("organization_id", input.organizationId)
    .eq("user_id", input.userId)
    .eq("module", input.module)
    .eq("action", input.action);
  if (!oErr && overrides && overrides.length > 0) {
    return (overrides as GrantRow[]).some((r) => r.allow !== false);
  }

  // Role-profile grants by org membership role (owner/admin/member) mapped to seeded slugs
  const { data: member } = await input.supabase
    .from("organization_members")
    .select("role")
    .eq("organization_id", input.organizationId)
    .eq("user_id", input.userId)
    .maybeSingle();
  const memberRole = (member?.role as string | undefined) ?? "member";
  const slug = memberRole === "owner" ? "owner" : memberRole === "admin" ? "admin" : null;

  if (slug) {
    const { data: role } = await input.supabase.from("permission_roles").select("id").eq("organization_id", input.organizationId).eq("slug", slug).maybeSingle();
    if (role?.id) {
      const { data: grants } = await input.supabase.from("permission_role_grants").select("module,action,scope").eq("role_id", role.id).eq("module", input.module).eq("action", input.action).limit(1);
      if (grants && grants.length > 0) return true;
    }
  }

  // If no explicit grants matched, preserve legacy access (no privilege loss)
  return legacyAllowed;
}
