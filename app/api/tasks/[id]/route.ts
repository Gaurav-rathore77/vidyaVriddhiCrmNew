import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function jsonError(error: string, status = 400, code?: string) { return Response.json({ error, code }, { status }); }

async function getAuth() {
  const supabase = await createClient();
  if (!supabase) return { error: jsonError("Supabase is not configured.", 503) } as const;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { error: jsonError("Unauthorized.", 401) } as const;
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return { error: Response.json({ error: active.error, code: active.code }, { status: active.status }) } as const;
  return { supabase, user, organization: active.organization } as const;
}

function nextDue(dueAt: string | null, type: string | null, interval: number | null) {
  const base = dueAt ? new Date(dueAt) : new Date();
  const n = Math.max(1, interval || 1);
  const d = new Date(base);
  if (type === "daily") d.setDate(d.getDate() + n);
  else if (type === "weekly") d.setDate(d.getDate() + (7 * n));
  else if (type === "monthly") d.setMonth(d.getMonth() + n);
  else if (type === "custom") d.setDate(d.getDate() + n);
  else return null;
  return d.toISOString();
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization } = auth;
  const { id } = await ctx.params;
  const { data: task, error } = await supabase.from("tasks").select("*, task_categories(id,name,slug)").eq("id", id).eq("organization_id", organization.organizationId).maybeSingle();
  if (error) return jsonError(error.message, 500);
  if (!task) return jsonError("Task not found.", 404);
  const { data: comments } = await supabase.from("task_comments").select("*").eq("task_id", id).eq("organization_id", organization.organizationId).order("created_at", { ascending: true });
  const { data: activity } = await supabase.from("task_activity").select("*").eq("task_id", id).eq("organization_id", organization.organizationId).order("created_at", { ascending: false }).limit(50);
  return Response.json({ data: task, comments: comments ?? [], activity: activity ?? [] });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => ({}));
  const isAdmin = organization.role === "owner" || organization.role === "admin";

  const { data: existing } = await supabase.from("tasks").select("*").eq("id", id).eq("organization_id", organization.organizationId).maybeSingle();
  if (!existing) return jsonError("Task not found.", 404);
  if (!isAdmin && existing.assigned_to !== user.id && existing.created_by !== user.id) return jsonError("Forbidden.", 403);

  // comment action
  if (body?.action === "comment") {
    const comment = String(body?.comment ?? "").trim();
    if (!comment) return jsonError("Comment is required.");
    const { data, error } = await supabase.from("task_comments").insert({ organization_id: organization.organizationId, task_id: id, user_id: user.id, comment }).select("*").single();
    if (error) return jsonError(error.message, 500);
    await supabase.from("task_activity").insert({ organization_id: organization.organizationId, task_id: id, user_id: user.id, action: "commented", details: {} });
    return Response.json({ data });
  }

  const patch: Record<string, unknown> = {};
  if (typeof body?.title === "string") patch.title = body.title.trim();
  if (body?.description !== undefined) patch.description = body.description || null;
  if (body?.categoryId !== undefined) patch.category_id = body.categoryId || null;
  if (body?.priority) patch.priority = body.priority;
  if (body?.status) patch.status = body.status;
  if (body?.dueAt !== undefined) patch.due_at = body.dueAt || null;
  if (body?.assignedTo !== undefined) {
    if (!isAdmin && body.assignedTo !== user.id) return jsonError("Only admins can reassign tasks.", 403);
    patch.assigned_to = body.assignedTo || null;
  }
  if (body?.attachmentUrl !== undefined) patch.attachment_url = body.attachmentUrl || null;
  if (body?.leadId !== undefined) patch.lead_id = body.leadId || null;
  if (body?.studentId !== undefined) patch.student_id = body.studentId || null;
  if (body?.applicationId !== undefined) patch.application_id = body.applicationId || null;
  if (body?.paymentId !== undefined) patch.payment_id = body.paymentId || null;
  if (body?.conversationId !== undefined) patch.conversation_id = body.conversationId || null;
  if (body?.status === "done" && !existing.completed_at) patch.completed_at = new Date().toISOString();
  if (body?.status && body.status !== "done") patch.completed_at = null;

  const { data, error } = await supabase.from("tasks").update(patch).eq("id", id).eq("organization_id", organization.organizationId).select("*, task_categories(id,name,slug)").single();
  if (error) return jsonError(error.message, 500);
  await supabase.from("task_activity").insert({ organization_id: organization.organizationId, task_id: id, user_id: user.id, action: "updated", details: patch });

  // recurrence generation on completion
  if (body?.status === "done" && existing.is_recurring && existing.recurrence_type) {
    const next = nextDue(existing.due_at, existing.recurrence_type, existing.recurrence_interval);
    const endOk = !existing.recurrence_end_at || (next && next.slice(0,10) <= existing.recurrence_end_at);
    if (next && endOk) {
      const { data: dup } = await supabase.from("tasks").select("id").eq("organization_id", organization.organizationId).eq("parent_task_id", existing.id).eq("due_at", next).maybeSingle();
      if (!dup) {
        await supabase.from("tasks").insert({
          organization_id: organization.organizationId,
          title: existing.title, description: existing.description, category_id: existing.category_id,
          priority: existing.priority, status: "todo", due_at: next, assigned_to: existing.assigned_to,
          created_by: existing.created_by, attachment_url: existing.attachment_url,
          lead_id: existing.lead_id, student_id: existing.student_id, application_id: existing.application_id,
          payment_id: existing.payment_id, conversation_id: existing.conversation_id,
          is_recurring: true, recurrence_type: existing.recurrence_type, recurrence_interval: existing.recurrence_interval,
          recurrence_end_at: existing.recurrence_end_at, parent_task_id: existing.id,
        });
      }
    }
  }

  return Response.json({ data });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { id } = await ctx.params;
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const { data: existing } = await supabase.from("tasks").select("id,created_by").eq("id", id).eq("organization_id", organization.organizationId).maybeSingle();
  if (!existing) return jsonError("Task not found.", 404);
  if (!isAdmin && existing.created_by !== user.id) return jsonError("Forbidden.", 403);
  const { error } = await supabase.from("tasks").delete().eq("id", id).eq("organization_id", organization.organizationId);
  if (error) return jsonError(error.message, 500);
  return Response.json({ ok: true });
}
