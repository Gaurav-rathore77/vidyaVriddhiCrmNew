import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function csvEscape(value: unknown) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  const organization = active.organization;
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month") || new Date().toISOString().slice(0, 7);
  const format = searchParams.get("format");
  const scope = searchParams.get("scope") === "team" && isAdmin ? "team" : "me";
  if (!/^\d{4}-\d{2}$/.test(month)) return Response.json({ error: "Invalid month." }, { status: 400 });

  const start = `${month}-01`;
  const endDate = new Date(`${month}-01T00:00:00Z`); endDate.setUTCMonth(endDate.getUTCMonth() + 1);
  const end = endDate.toISOString().slice(0, 10);

  let q = supabase.from("attendance_days").select("*")
    .eq("organization_id", organization.organizationId).gte("attendance_date", start).lt("attendance_date", end);
  if (scope === "me") q = q.eq("user_id", user.id);
  const { data: rows, error: qErr } = await q.order("attendance_date", { ascending: true });
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });

  // resolve names for team
  const nameById = new Map<string, string>();
  if (scope === "team") {
    const admin = createWhatsAppAdminClient();
    const { data: members } = await admin.from("organization_members").select("user_id").eq("organization_id", organization.organizationId);
    await Promise.all((members ?? []).map(async (m: { user_id: string }) => {
      const { data } = await admin.auth.admin.getUserById(m.user_id);
      const u = data?.user;
      const name = (typeof u?.user_metadata?.full_name === "string" && u.user_metadata.full_name)
        || (typeof u?.user_metadata?.name === "string" && u.user_metadata.name)
        || u?.email || m.user_id;
      nameById.set(m.user_id, name);
    }));
  } else {
    nameById.set(user.id, user.email ?? user.id);
  }

  const byUser = new Map<string, { userId: string; name: string; present: number; absent: number; halfDay: number; late: number; onLeave: number; workMinutes: number; days: number }>();
  for (const row of rows ?? []) {
    const entry = byUser.get(row.user_id) ?? { userId: row.user_id, name: nameById.get(row.user_id) ?? row.user_id, present: 0, absent: 0, halfDay: 0, late: 0, onLeave: 0, workMinutes: 0, days: 0 };
    entry.days += 1;
    entry.workMinutes += Number(row.work_minutes ?? 0);
    if (row.status === "present") entry.present += 1;
    if (row.status === "absent") entry.absent += 1;
    if (row.status === "half_day") entry.halfDay += 1;
    if (row.status === "late") entry.late += 1;
    if (row.status === "on_leave") entry.onLeave += 1;
    byUser.set(row.user_id, entry);
  }
  const report = Array.from(byUser.values()).map((r) => ({
    ...r,
    totalHours: +(r.workMinutes / 60).toFixed(2),
    presentPercent: r.days ? +(((r.present + r.late + r.halfDay) / r.days) * 100).toFixed(1) : 0,
  }));

  if (format === "csv") {
    const header = ["Name","Present","Late","Half Day","Absent","On Leave","Total Hours","Present %"];
    const lines = [header.join(",")].concat(report.map((r) => [r.name, r.present, r.late, r.halfDay, r.absent, r.onLeave, r.totalHours, r.presentPercent].map(csvEscape).join(",")));
    return new Response(lines.join("\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="attendance-${month}.csv"` } });
  }

  return Response.json({ data: report, month, scope });
}
