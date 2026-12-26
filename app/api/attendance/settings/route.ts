import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(error: string, status = 400, code?: string) {
  return Response.json({ error, code }, { status });
}

async function getAuth() {
  const supabase = await createClient();
  if (!supabase) return { error: jsonError("Supabase is not configured.", 503) } as const;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { error: jsonError("Unauthorized.", 401) } as const;
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return { error: Response.json({ error: active.error, code: active.code }, { status: active.status }) } as const;
  return { supabase, user, organization: active.organization } as const;
}

export async function GET() {
  const auth = await getAuth();
  if ("error" in auth) return auth.error;
  const { supabase, organization } = auth;
  const { data } = await supabase.from("attendance_settings").select("*").eq("organization_id", organization.organizationId).maybeSingle();
  return Response.json({ data });
}

export async function PATCH(request: Request) {
  const auth = await getAuth();
  if ("error" in auth) return auth.error;
  const { supabase, organization } = auth;
  if (organization.role !== "owner" && organization.role !== "admin") return jsonError("Forbidden.", 403);
  const body = await request.json().catch(() => ({}));
  const patch: Record<string, unknown> = {};
  for (const k of ["workday_start","workday_end","grace_minutes","half_day_hours","full_day_hours","auto_absent_enabled","location_required"] as const) {
    if (body[k] !== undefined) patch[k] = body[k];
  }
  const { data, error } = await supabase.from("attendance_settings").update(patch).eq("organization_id", organization.organizationId).select("*").single();
  if (error) return jsonError(error.message, 500);
  return Response.json({ data, message: "Settings updated." });
}
