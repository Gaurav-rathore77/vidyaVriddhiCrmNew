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
  const { supabase, user, organization } = auth;
  const { searchParams } = new URL(request.url);
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const scope = searchParams.get("scope") || "my";
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  let q = supabase.from("staff_work_logs").select("*").eq("organization_id", organization.organizationId).order("log_date", { ascending: false });
  if (scope === "my" || !isAdmin) q = q.eq("user_id", user.id);
  else if (searchParams.get("userId")) q = q.eq("user_id", String(searchParams.get("userId")));
  if (from) q = q.gte("log_date", from);
  if (to) q = q.lte("log_date", to);
  const { data, error } = await q.limit(200);
  if (error) return jsonError(error.message, 500);
  return Response.json({ data: data ?? [], role: organization.role, currentUserId: user.id });
}

export async function POST(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const body = await request.json().catch(() => ({}));
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const userId = body?.userId ? String(body.userId) : user.id;
  if (!isAdmin && userId !== user.id) return jsonError("You cannot modify another employee's work log.", 403);
  const logDate = String(body?.logDate || new Date().toISOString().slice(0,10));
  const row = {
    organization_id: organization.organizationId,
    user_id: userId,
    log_date: logDate,
    calls_made: Math.max(0, Number(body?.callsMade || 0)),
    leads_contacted: Math.max(0, Number(body?.leadsContacted || 0)),
    follow_ups_completed: Math.max(0, Number(body?.followUpsCompleted || 0)),
    meetings_conducted: Math.max(0, Number(body?.meetingsConducted || 0)),
    documents_verified: Math.max(0, Number(body?.documentsVerified || 0)),
    applications_processed: Math.max(0, Number(body?.applicationsProcessed || 0)),
    admissions_converted: Math.max(0, Number(body?.admissionsConverted || 0)),
    other_activities: body?.otherActivities ? String(body.otherActivities) : null,
    notes: body?.notes ? String(body.notes) : null,
  };
  const { data, error } = await supabase.from("staff_work_logs").upsert(row, { onConflict: "organization_id,user_id,log_date" }).select("*").single();
  if (error) return jsonError(error.message, 500);
  await supabase.from("activity_history").insert({ organization_id: organization.organizationId, actor_id: user.id, entity_type: "work_log", entity_id: data.id, action: "upserted", details: { userId, logDate } });
  return Response.json({ data });
}
