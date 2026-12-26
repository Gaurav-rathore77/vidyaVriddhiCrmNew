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

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization, user } = auth;
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  if (!isAdmin) return jsonError("Only admins/managers can approve or reject requests.", 403);
  const { id } = await ctx.params;
  const body = await request.json().catch(() => ({}));
  const status = String(body?.status || "");
  if (!["approved","rejected"].includes(status)) return jsonError("status must be approved or rejected.");
  const comment = body?.comment ? String(body.comment) : null;
  const { data: existing } = await supabase.from("approval_requests").select("*").eq("id", id).eq("organization_id", organization.organizationId).maybeSingle();
  if (!existing) return jsonError("Request not found.", 404);
  if (existing.status !== "pending") return jsonError("Request already decided.", 409);

  const { data, error } = await supabase.from("approval_requests").update({ status, approver_id: user.id, decision_comment: comment, decided_at: new Date().toISOString() }).eq("id", id).eq("organization_id", organization.organizationId).select("*").single();
  if (error) return jsonError(error.message, 500);
  await supabase.from("approval_actions").insert({ organization_id: organization.organizationId, approval_request_id: id, action: status, actor_id: user.id, comment });
  await supabase.from("activity_history").insert({ organization_id: organization.organizationId, actor_id: user.id, entity_type: "approval_request", entity_id: id, action: status, details: { comment } });
  await supabase.from("notifications").insert({ organization_id: organization.organizationId, user_id: existing.requested_by, type: "approval_decision", title: `Request ${status}`, body: existing.title, entity_type: "approval_request", entity_id: id });
  return Response.json({ data });
}
