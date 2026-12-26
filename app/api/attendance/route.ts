import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AttendanceStatus = "present" | "absent" | "half_day" | "late" | "on_leave";

function jsonError(error: string, status = 400, code?: string) {
  return Response.json({ error, code }, { status });
}

function getClientIp(request: Request) {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]?.trim() || null;
  return request.headers.get("x-real-ip");
}

function minutesBetween(start: string, end: string) {
  return Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000));
}

async function getAuth() {
  const supabase = await createClient();
  if (!supabase) return { error: jsonError("Supabase is not configured.", 503, "SUPABASE_NOT_CONFIGURED") } as const;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { error: jsonError("Unauthorized.", 401, "UNAUTHENTICATED") } as const;
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return { error: Response.json({ error: active.error, code: active.code }, { status: active.status }) } as const;
  return { supabase, user, organization: active.organization } as const;
}

async function ensureSettings(supabase: { from: (t: string) => any }, organizationId: string) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { data } = await supabase.from("attendance_settings").select("*").eq("organization_id", organizationId).maybeSingle();
  if (data) return data;
  const { data: created } = await supabase.from("attendance_settings").insert({ organization_id: organizationId }).select("*").single();
  return created;
}

export async function GET(request: Request) {
  const auth = await getAuth();
  if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month"); // YYYY-MM
  const date = searchParams.get("date") || new Date().toISOString().slice(0, 10);
  const scope = searchParams.get("scope") === "team" && (organization.role === "owner" || organization.role === "admin") ? "team" : "me";

  const settings = await ensureSettings(supabase, organization.organizationId);

  let dayQuery = supabase.from("attendance_days").select("*")
    .eq("organization_id", organization.organizationId)
    .eq("attendance_date", date);
  if (scope === "me") dayQuery = dayQuery.eq("user_id", user.id);
  const { data: todayRows, error: dayError } = await dayQuery.order("first_check_in_at", { ascending: true });
  if (dayError) return jsonError(dayError.message, 500);

  let listQuery = supabase.from("attendance_days").select("*").eq("organization_id", organization.organizationId);
  if (scope === "me") listQuery = listQuery.eq("user_id", user.id);
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const start = `${month}-01`;
    const endDate = new Date(`${month}-01T00:00:00Z`);
    endDate.setUTCMonth(endDate.getUTCMonth() + 1);
    listQuery = listQuery.gte("attendance_date", start).lt("attendance_date", endDate.toISOString().slice(0, 10));
  } else {
    listQuery = listQuery.gte("attendance_date", date.slice(0, 8) + "01").lte("attendance_date", date);
  }
  const { data: rows, error: listError } = await listQuery.order("attendance_date", { ascending: false }).limit(500);
  if (listError) return jsonError(listError.message, 500);

  // Open session for current user today
  const { data: openSession } = await supabase.from("attendance_sessions").select("*")
    .eq("organization_id", organization.organizationId).eq("user_id", user.id).is("check_out_at", null)
    .gte("check_in_at", `${date}T00:00:00.000Z`).order("check_in_at", { ascending: false }).limit(1).maybeSingle();

  // Team summary (admins)
  let summary: Record<string, unknown> | null = null;
  if (organization.role === "owner" || organization.role === "admin") {
    const { data: allToday } = await supabase.from("attendance_days").select("status,user_id")
      .eq("organization_id", organization.organizationId).eq("attendance_date", date);
    const { count: memberCount } = await supabase.from("organization_members").select("user_id", { count: "exact", head: true })
      .eq("organization_id", organization.organizationId);
    const byStatus = { present: 0, absent: 0, half_day: 0, late: 0, on_leave: 0 } as Record<AttendanceStatus, number>;
    for (const r of allToday ?? []) byStatus[(r.status as AttendanceStatus)] = (byStatus[(r.status as AttendanceStatus)] ?? 0) + 1;
    const presentish = byStatus.present + byStatus.late + byStatus.half_day;
    summary = { date, memberCount: memberCount ?? 0, ...byStatus, presentToday: presentish, absentToday: Math.max(0, (memberCount ?? 0) - presentish - byStatus.on_leave) };
  }

  return Response.json({ data: rows ?? [], today: todayRows ?? [], openSession, settings, summary, scope, currentUserId: user.id, role: organization.role });
}

export async function POST(request: Request) {
  const auth = await getAuth();
  if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const body = await request.json().catch(() => ({}));
  const action = body?.action as string;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const settings = await ensureSettings(supabase, organization.organizationId);

  if (action !== "check_in" && action !== "check_out") return jsonError("Invalid action.");

  // Optional IP restriction
  const ip = getClientIp(request);
  if (Array.isArray(settings?.ip_allowlist) && settings.ip_allowlist.length > 0 && ip && !settings.ip_allowlist.includes(ip)) {
    return jsonError("Check-in is not allowed from this IP address.", 403, "IP_NOT_ALLOWED");
  }

  const { data: day } = await supabase.from("attendance_days").select("*")
    .eq("organization_id", organization.organizationId).eq("user_id", user.id).eq("attendance_date", today).maybeSingle();
  const { data: open } = await supabase.from("attendance_sessions").select("*")
    .eq("organization_id", organization.organizationId).eq("user_id", user.id).is("check_out_at", null)
    .order("check_in_at", { ascending: false }).limit(1).maybeSingle();

  if (action === "check_in") {
    if (open) return jsonError("You already have an active check-in. Please check out first.", 409, "ALREADY_CHECKED_IN");
    let attendanceDayId = day?.id;
    const grace = Number(settings?.grace_minutes ?? 15);
    const [hh, mm] = String(settings?.workday_start ?? "09:30").split(":").map(Number);
    const start = new Date(now); start.setHours(hh || 9, mm || 30, 0, 0);
    const lateMinutes = Math.max(0, Math.round((now.getTime() - (start.getTime() + grace * 60000)) / 60000));
    const isLate = now.getTime() > start.getTime() + grace * 60000;
    const status: AttendanceStatus = isLate ? "late" : "present";

    if (!attendanceDayId) {
      const { data: created, error } = await supabase.from("attendance_days").insert({
        organization_id: organization.organizationId,
        user_id: user.id,
        attendance_date: today,
        status,
        first_check_in_at: now.toISOString(),
        is_late: isLate,
        late_minutes: lateMinutes,
        source: "web",
      }).select("*").single();
      if (error) return jsonError(error.message, 500);
      attendanceDayId = created.id;
    } else if (!day.first_check_in_at) {
      await supabase.from("attendance_days").update({ first_check_in_at: now.toISOString(), status: day.status === "on_leave" ? day.status : status, is_late: isLate, late_minutes: lateMinutes }).eq("id", day.id).eq("organization_id", organization.organizationId);
    }

    const location = body?.location && typeof body.location === "object" ? body.location : null;
    if (settings?.location_required && !location) return jsonError("Location is required for check-in.", 400, "LOCATION_REQUIRED");
    const { data: session, error: sErr } = await supabase.from("attendance_sessions").insert({
      organization_id: organization.organizationId,
      attendance_day_id: attendanceDayId,
      user_id: user.id,
      check_in_at: now.toISOString(),
      check_in_ip: ip,
      check_in_location: location,
    }).select("*").single();
    if (sErr) return jsonError(sErr.message, 500);
    return Response.json({ data: session, message: "Checked in successfully." });
  }

  // check_out
  if (!open) return jsonError("No active check-in found.", 409, "NOT_CHECKED_IN");
  const location = body?.location && typeof body.location === "object" ? body.location : null;
  const breakMinutes = Math.max(0, Number(body?.breakMinutes ?? 0));
  const { data: session, error: outErr } = await supabase.from("attendance_sessions").update({
    check_out_at: now.toISOString(),
    check_out_ip: ip,
    check_out_location: location,
    break_minutes: breakMinutes,
  }).eq("id", open.id).eq("organization_id", organization.organizationId).eq("user_id", user.id).is("check_out_at", null).select("*").single();
  if (outErr) return jsonError(outErr.message, 500);

  // Recompute day totals
  const { data: sessions } = await supabase.from("attendance_sessions").select("check_in_at,check_out_at,break_minutes")
    .eq("attendance_day_id", open.attendance_day_id).eq("organization_id", organization.organizationId);
  let workMinutes = 0; let totalBreak = 0;
  for (const s of sessions ?? []) {
    totalBreak += Number(s.break_minutes ?? 0);
    if (s.check_out_at) workMinutes += Math.max(0, minutesBetween(s.check_in_at, s.check_out_at) - Number(s.break_minutes ?? 0));
  }
  const [eh, em] = String(settings?.workday_end ?? "18:00").split(":").map(Number);
  const end = new Date(now); end.setHours(eh || 18, em || 0, 0, 0);
  const isEarly = now.getTime() < end.getTime() - 15 * 60000;
  const halfDayHours = Number(settings?.half_day_hours ?? 4);
  const fullDayHours = Number(settings?.full_day_hours ?? 8);
  let status: AttendanceStatus = (day?.is_late ? "late" : "present");
  if (workMinutes > 0 && workMinutes < halfDayHours * 60) status = "half_day";
  else if (workMinutes >= fullDayHours * 60 && day?.is_late) status = "late";
  else if (workMinutes >= halfDayHours * 60) status = day?.is_late ? "late" : "present";
  await supabase.from("attendance_days").update({
    last_check_out_at: now.toISOString(),
    work_minutes: workMinutes,
    break_minutes: totalBreak,
    is_early_departure: isEarly,
    status: day?.status === "on_leave" ? "on_leave" : status,
  }).eq("id", open.attendance_day_id).eq("organization_id", organization.organizationId);

  return Response.json({ data: session, message: "Checked out successfully." });
}
