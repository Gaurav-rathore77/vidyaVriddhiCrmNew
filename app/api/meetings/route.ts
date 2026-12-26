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
function csvEscape(v: unknown) { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

async function findConflicts(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, hostUserId: string, startAt: string, endAt: string, excludeId?: string) {
  if (!supabase || !hostUserId) return [];
  let q = supabase.from("meetings").select("id,title,start_at,end_at,status").eq("organization_id", orgId).eq("host_user_id", hostUserId)
    .in("status", ["scheduled"]).lt("start_at", endAt).gt("end_at", startAt);
  if (excludeId) q = q.neq("id", excludeId);
  const { data } = await q.limit(10);
  return data ?? [];
}

export async function GET(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { searchParams } = new URL(request.url);
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const scope = searchParams.get("scope") || "my";
  const status = searchParams.get("status");
  const host = searchParams.get("host");
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const q = searchParams.get("q")?.trim();
  const format = searchParams.get("format");
  const report = searchParams.get("report");

  let query = supabase.from("meetings").select("*", { count: "exact" }).eq("organization_id", organization.organizationId).order("start_at", { ascending: true });
  if (scope === "my" || !isAdmin) query = query.eq("host_user_id", user.id);
  if (host && isAdmin) query = query.eq("host_user_id", host);
  if (status) query = query.eq("status", status);
  if (from) query = query.gte("start_at", from);
  if (to) query = query.lte("start_at", to);
  if (q) query = query.ilike("title", `%${q}%`);
  const { data, error, count } = await query.limit(500);
  if (error) return jsonError(error.message, 500);

  if (format === "csv") {
    const header = ["Title","Date","Start","End","Type","Mode","Status","Host","Lead","Student","Outcome"];
    const lines = [header.join(",")].concat((data ?? []).map((m: Record<string, unknown>) => [m.title,m.meeting_date,m.start_at,m.end_at,m.meeting_type,m.mode,m.status,m.host_user_id,m.lead_id||"",m.student_id||"",m.outcome||""].map(csvEscape).join(",")));
    return new Response(lines.join("\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=meetings.csv" } });
  }

  if (report === "summary") {
    const all = (data ?? []) as Array<Record<string, unknown>>;
    const total = all.length;
    const completed = all.filter((m) => m.status === "completed").length;
    const noShow = all.filter((m) => m.status === "no_show").length;
    const scheduled = all.filter((m) => m.status === "scheduled").length;
    const cancelled = all.filter((m) => m.status === "cancelled").length;
    const byHost: Record<string, { total: number; completed: number; no_show: number }> = {};
    for (const m of all) {
      const k = String(m.host_user_id || "unassigned");
      byHost[k] = byHost[k] || { total: 0, completed: 0, no_show: 0 };
      byHost[k].total++; if (m.status === "completed") byHost[k].completed++; if (m.status === "no_show") byHost[k].no_show++;
    }
    return Response.json({ data: { total, completed, noShow, scheduled, cancelled, noShowRate: total ? Math.round((noShow / total) * 100) : 0, byHost } });
  }

  const { data: availability } = await supabase.from("counselor_availability").select("*").eq("organization_id", organization.organizationId).order("weekday");
  return Response.json({ data: data ?? [], count: count ?? 0, role: organization.role, currentUserId: user.id, availability: availability ?? [] });
}

export async function POST(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const body = await request.json().catch(() => ({}));
  const title = String(body?.title ?? "").trim();
  if (!title) return jsonError("Meeting title is required.");
  const startAt = String(body?.startAt ?? "");
  const endAt = String(body?.endAt ?? "");
  if (!startAt || !endAt) return jsonError("Start and end time are required.");
  if (new Date(endAt) <= new Date(startAt)) return jsonError("End time must be after start time.");
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const hostUserId = body?.hostUserId ? String(body.hostUserId) : user.id;
  if (!isAdmin && hostUserId !== user.id) return jsonError("You can only schedule meetings for yourself.", 403);

  // availability / working-hours guard (if availability configured for host)
  const start = new Date(startAt);
  const weekday = start.getUTCDay();
  const { data: slots } = await supabase.from("counselor_availability").select("*").eq("organization_id", organization.organizationId).eq("user_id", hostUserId).eq("weekday", weekday).eq("is_active", true);
  if ((slots ?? []).length > 0) {
    const startHM = startAt.slice(11, 16); const endHM = endAt.slice(11, 16);
    const ok = (slots ?? []).some((s: Record<string, unknown>) => startHM >= String(s.start_time).slice(0,5) && endHM <= String(s.end_time).slice(0,5));
    if (!ok && !body?.force) return jsonError("Booking is outside configured working hours for this counselor.", 409, "OUTSIDE_WORKING_HOURS", { workingHours: slots });
  }

  const conflicts = await findConflicts(supabase, organization.organizationId, hostUserId, startAt, endAt);
  if (conflicts.length > 0 && !body?.force) return jsonError("Scheduling conflict detected. Choose another slot or use force.", 409, "MEETING_CONFLICT", { conflicts });

  const row = {
    organization_id: organization.organizationId,
    title,
    description: body?.description ? String(body.description) : null,
    meeting_date: startAt.slice(0, 10),
    start_at: startAt,
    end_at: endAt,
    meeting_type: String(body?.meetingType || "Counseling"),
    host_user_id: hostUserId,
    lead_id: body?.leadId || null,
    student_id: body?.studentId || null,
    mode: ["Call","WhatsApp","Office","Google Meet","Video","Other"].includes(body?.mode) ? body.mode : "Call",
    location: body?.location ? String(body.location) : null,
    meeting_url: body?.meetingUrl ? String(body.meetingUrl) : null,
    attachment_url: body?.attachmentUrl ? String(body.attachmentUrl) : null,
    status: "scheduled",
    reminder_minutes: Number.isFinite(Number(body?.reminderMinutes)) ? Number(body.reminderMinutes) : 30,
    created_by: user.id,
  };
  const { data, error } = await supabase.from("meetings").insert(row).select("*").single();
  if (error) return jsonError(error.message, 500);

  // participants (optional simple list)
  const participants = Array.isArray(body?.participants) ? body.participants : [];
  if (participants.length) {
    const rows = participants
      .filter((p: Record<string, unknown>) => p && (p.name || p.email || p.phone || p.userId))
      .map((p: Record<string, unknown>) => ({
      organization_id: organization.organizationId, meeting_id: data.id, user_id: (p.userId as string) || null, name: (p.name as string) || null, email: (p.email as string) || null, phone: (p.phone as string) || null, role: (p.role as string) || "participant",
    }));
    if (rows.length) await supabase.from("meeting_participants").insert(rows);
  }

  // in-app reminder/notification (immediate record; delivery scheduler can be added later)
  if (hostUserId) {
    await supabase.from("notifications").insert({ organization_id: organization.organizationId, user_id: hostUserId, type: "meeting_scheduled", title: "Meeting scheduled", body: `${title} at ${new Date(startAt).toLocaleString()}`, entity_type: "meeting", entity_id: data.id });
  }
  return Response.json({ data, conflicts }, { status: 201 });
}
