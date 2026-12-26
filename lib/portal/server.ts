import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export type PortalStudent = {
  authUserId: string;
  email: string;
  organizationId: string;
  studentId: string;
};

export async function getPortalStudent(): Promise<PortalStudent | null> {
  const supabase = await createClient();
  if (!supabase) return null;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  // Read mapping via user session (RLS allows self select). Fallback to admin for robustness.
  const { data: map } = await supabase
    .from("student_portal_accounts")
    .select("organization_id, student_id, auth_user_id, email, is_active")
    .eq("auth_user_id", user.id)
    .eq("is_active", true)
    .maybeSingle();

  const row = map as { organization_id: string; student_id: string; auth_user_id: string; email: string } | null;
  if (!row) return null;
  return { authUserId: row.auth_user_id, email: row.email, organizationId: row.organization_id, studentId: row.student_id };
}

export async function requirePortalStudent() {
  const student = await getPortalStudent();
  if (!student) return { error: "Unauthorized", status: 401 as const };
  return { student, admin: createAdminClient() };
}
