import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function jsonError(error: string, status = 400, code?: string, extra?: Record<string, unknown>) { return Response.json({ error, code, ...extra }, { status }); }

async function getAuth() {
  const supabase = await createClient();
  if (!supabase) return { error: jsonError("Supabase is not configured.", 503) } as const;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { error: jsonError("Unauthorized.", 401) } as const;
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return { error: Response.json({ error: active.error, code: active.code }, { status: active.status }) } as const;
  return { supabase, user, organization: active.organization } as const;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function findConflicts(supabase: any, orgId: string, hostUserId: string, startAt: string, endAt: string, excludeId?: string) {
  let q = supabase.from("meetings").select("id,title,start_at,end_at,status").eq("organization_id", orgId).eq("host_user_id", hostUserId)
    .in("status", ["scheduled"]).lt("start_at", endAt).gt("end_at", startAt);
  if (excludeId) q = q.neq("id", excludeId);
  const { data } = await q.limit(10);
  return data ?? [];
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization } = auth;
  const { id } = await ctx.params;
  const { data: meeting, error } = await supabase.from("meetings").select("*").eq("id", id).eq("organization_id", organization.organizationId).maybeSingle();
  if (error) return jsonError(error.message, 500);
  if (!meeting) return jsonError("Meeting not found.", 404);
  const { data: participants } = await supabase.from("meeting_participants").select("*").eq("meeting_id", id).eq("organization_id", organization.organizationId).order("created_at");
  return Response.json({ data: meeting, participants: participants ?? [] });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { id } = await ctx.params;
  const body = await request.json().catch(() => ({}));
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const { data: existing } = await supabase.from("meetings").select("*").eq("id", id).eq("organization_id", organization.organizationId).maybeSingle();
  if (!existing) return jsonError("Meeting not found.", 404);
  if (!isAdmin && existing.host_user_id !== user.id && existing.created_by !== user.id) return jsonError("Forbidden.", 403);

  // create follow-up task action
  if (body?.action === "create_follow_up_task") {
    const title = String(body?.title || `Follow-up: ${existing.title}`).trim();
    const dueAt = body?.dueAt || (existing.follow_up_date ? `${existing.follow_up_date}T09:00:00.000Z` : null);
    const { data: task, error } = await supabase.from("tasks").insert({
      organization_id: organization.organizationId,
      title,
      description: body?.description || existing.next_action || `Follow-up from meeting: ${existing.title}`,
      category_id: body?.categoryId || null,
      priority: body?.priority || "Medium",
      status: "todo",
      due_at: dueAt,
      assigned_to: existing.host_user_id || user.id,
      created_by: user.id,
      lead_id: existing.lead_id,
      student_id: existing.student_id,
      conversation_id: null,
    }).select("*").single();
    if (error) return jsonError(error.message, 500);
    await supabase.from("task_activity").insert({ organization_id: organization.organizationId, task_id: task.id, user_id: user.id, action: "created_from_meeting", details: { meetingId: id } });
    return Response.json({ data: task }, { status: 201 });
  }

  const patch: Record<string, unknown> = {};
  const map: Record<string, string> = { title: "title", description: "description", meetingType: "meeting_type", mode: "mode", location: "location", meetingUrl: "meeting_url", attachmentUrl: "attachment_url", status: "status", outcome: "outcome", summary: "summary", discussionNotes: "discussion_notes", nextAction: "next_action", leadId: "lead_id", studentId: "student_id", hostUserId: "host_user_id" };
  for (const [k, col] of Object.entries(map)) if (body?.[k] !== undefined) patch[col] = body[k] === "" ? null : body[k];
  if (body?.startAt) { patch.start_at = body.startAt; patch.meeting_date = String(body.startAt).slice(0, 10); }
  if (body?.endAt) patch.end_at = body.endAt;
  if (body?.followUpDate !== undefined) patch.follow_up_date = body.followUpDate || null;
  if (body?.reminderMinutes !== undefined) patch.reminder_minutes = Number(body.reminderMinutes);

  const nextStart = String(patch.start_at ?? existing.start_at);
  const nextEnd = String(patch.end_at ?? existing.end_at);
  const nextHost = String(patch.host_user_id ?? existing.host_user_id ?? "");
  if (new Date(nextEnd) <= new Date(nextStart)) return jsonError("End time must be after start time.");
  const status = String(patch.status ?? existing.status);
  if ((patch.start_at || patch.end_at || patch.host_user_id) && status === "scheduled") {
    const conflicts = await findConflicts(supabase, organization.organizationId, nextHost, nextStart, nextEnd, id);
    if (conflicts.length > 0 && !body?.force) return jsonError("Scheduling conflict detected.", 409, "MEETING_CONFLICT", { conflicts });
  }
  if (status === "rescheduled") {
    // keep record as rescheduled; actual new slot should be a new meeting or updated times + scheduled
  }

  const { data, error } = await supabase.from("meetings").update(patch).eq("id", id).eq("organization_id", organization.organizationId).select("*").single();
  if (error) return jsonError(error.message, 500);

  // notification on status change
  if (body?.status && body.status !== existing.status && data.host_user_id) {
    await supabase.from("notifications").insert({ organization_id: organization.organizationId, user_id: data.host_user_id, type: "meeting_status", title: "Meeting status updated", body: `${data.title}: ${body.status}`, entity_type: "meeting", entity_id: id });
  }
  return Response.json({ data });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { id } = await ctx.params;
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const { data: existing } = await supabase.from("meetings").select("id,created_by,host_user_id").eq("id", id).eq("organization_id", organization.organizationId).maybeSingle();
  if (!existing) return jsonError("Meeting not found.", 404);
  if (!isAdmin && existing.created_by !== user.id && existing.host_user_id !== user.id) return jsonError("Forbidden.", 403);
  const { error } = await supabase.from("meetings").delete().eq("id", id).eq("organization_id", organization.organizationId);
  if (error) return jsonError(error.message, 500);
  return Response.json({ ok: true });
}
