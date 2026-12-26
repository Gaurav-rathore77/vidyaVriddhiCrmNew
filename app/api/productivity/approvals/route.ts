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
  let q = supabase.from("approval_requests").select("*").eq("organization_id", organization.organizationId).order("created_at", { ascending: false });
  const status = searchParams.get("status");
  if (status) q = q.eq("status", status);
  if (!isAdmin) q = q.eq("requested_by", user.id);
  const { data, error } = await q.limit(200);
  if (error) return jsonError(error.message, 500);
  return Response.json({ data: data ?? [], role: organization.role, currentUserId: user.id });
}

export async function POST(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization, user } = auth;
  const body = await request.json().catch(() => ({}));
  const title = String(body?.title || "").trim();
  const requestType = String(body?.requestType || "");
  if (!title || !requestType) return jsonError("title and requestType are required.");
  const row = {
    organization_id: organization.organizationId,
    request_type: requestType,
    title,
    description: body?.description ? String(body.description) : null,
    amount: body?.amount === "" || body?.amount == null ? null : Number(body.amount),
    status: "pending",
    requested_by: user.id,
    lead_id: body?.leadId || null,
    student_id: body?.studentId || null,
    application_id: body?.applicationId || null,
  };
  const { data, error } = await supabase.from("approval_requests").insert(row).select("*").single();
  if (error) return jsonError(error.message, 500);
  await supabase.from("approval_actions").insert({ organization_id: organization.organizationId, approval_request_id: data.id, action: "submitted", actor_id: user.id, comment: row.description });
  await supabase.from("activity_history").insert({ organization_id: organization.organizationId, actor_id: user.id, entity_type: "approval_request", entity_id: data.id, action: "submitted", details: { requestType, title } });
  // notify admins/owner? simplest: no broadcast lookup; admins see queue.
  return Response.json({ data }, { status: 201 });
}
