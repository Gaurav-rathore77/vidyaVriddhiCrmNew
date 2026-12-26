import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  const orgId = active.organization.organizationId;

  const { data: payments, error: pErr } = await supabase.from("payments").select("amount,status,fee_type,created_at,due_date,student_name").eq("organization_id", orgId).limit(5000);
  if (pErr) return Response.json({ error: pErr.message }, { status: 500 });
  const rows = (payments ?? []) as Array<Record<string, unknown>>;
  const sum = (f: (r: Record<string, unknown>) => boolean) => rows.filter(f).reduce((n, r) => n + Number(r.amount || 0), 0);
  const now = new Date().toISOString().slice(0,10);
  const month = now.slice(0,7);

  const byStatus: Record<string, number> = {};
  const byFeeType: Record<string, number> = {};
  for (const r of rows) {
    const status = String(r.status || "Unknown");
    const feeType = String(r.fee_type || "Other");
    byStatus[status] = (byStatus[status] || 0) + Number(r.amount || 0);
    byFeeType[feeType] = (byFeeType[feeType] || 0) + Number(r.amount || 0);
  }

  return Response.json({ data: {
    totalCollected: sum((r) => r.status === "Paid"),
    pendingPayments: sum((r) => ["Pending","Partially paid"].includes(String(r.status))),
    overduePayments: sum((r) => r.status === "Overdue" || (r.status !== "Paid" && !!r.due_date && String(r.due_date) < now)),
    monthlyCollection: sum((r) => r.status === "Paid" && String(r.created_at).slice(0,7) === month),
    byStatus,
    byFeeType,
    count: rows.length,
  }});
}
