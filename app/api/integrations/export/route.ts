import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED: Record<string, string> = {
  leads: "leads",
  students: "students",
  applications: "applications",
  tasks: "tasks",
  attendance: "attendance_logs",
  payments: "payments",
};

function csvEscape(v: unknown) { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

export async function GET(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });

  const { searchParams } = new URL(request.url);
  const entity = String(searchParams.get("entity") || "leads");
  const table = ALLOWED[entity];
  if (!table) return Response.json({ error: "Unsupported export entity." }, { status: 400 });

  const { data, error: qErr } = await supabase.from(table).select("*").eq("organization_id", active.organization.organizationId).limit(5000);
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const cols = rows.length ? Object.keys(rows[0]).filter((c) => c !== "search_document") : ["id"];
  const lines = [cols.join(","), ...rows.map((r) => cols.map((c) => csvEscape(r[c])).join(","))];
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${entity}-export.csv"` } });
}
