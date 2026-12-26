import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function jsonError(error: string, status = 400) { return Response.json({ error }, { status }); }

async function getAuth() {
  const supabase = await createClient();
  if (!supabase) return { error: jsonError("Supabase is not configured.", 503) } as const;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { error: jsonError("Unauthorized.", 401) } as const;
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return { error: Response.json({ error: active.error, code: active.code }, { status: active.status }) } as const;
  return { supabase, user, organization: active.organization } as const;
}

export async function GET(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization, user } = auth;
  const { searchParams } = new URL(request.url);
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  let q = supabase.from("performance_targets").select("*").eq("organization_id", organization.organizationId).order("period_start", { ascending: false });
  const periodStart = searchParams.get("periodStart");
  const userId = searchParams.get("userId");
  if (periodStart) q = q.eq("period_start", periodStart);
  if (!isAdmin) q = q.or(`user_id.eq.${user.id},user_id.is.null`);
  else if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q.limit(500);
  if (error) return jsonError(error.message, 500);
  return Response.json({ data: data ?? [], role: organization.role, currentUserId: user.id });
}

export async function POST(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization, user } = auth;
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  if (!isAdmin) return jsonError("Only admins/managers can set targets.", 403);
  const body = await request.json().catch(() => ({}));
  const row = {
    organization_id: organization.organizationId,
    user_id: body?.userId || null,
    period_type: body?.periodType === "daily" ? "daily" : "monthly",
    period_start: String(body?.periodStart || ""),
    period_end: String(body?.periodEnd || body?.periodStart || ""),
    metric: String(body?.metric || ""),
    target_value: Math.max(0, Number(body?.targetValue || 0)),
    created_by: user.id,
  };
  if (!row.period_start || !row.metric) return jsonError("periodStart and metric are required.");
  const { data, error } = await supabase.from("performance_targets").upsert(row, { onConflict: "organization_id,user_id,period_type,period_start,metric" }).select("*").single();
  if (error) return jsonError(error.message, 500);
  await supabase.from("activity_history").insert({ organization_id: organization.organizationId, actor_id: user.id, entity_type: "performance_target", entity_id: data.id, action: "upserted", details: { metric: row.metric, userId: row.user_id, periodStart: row.period_start } });
  return Response.json({ data }, { status: 201 });
}
