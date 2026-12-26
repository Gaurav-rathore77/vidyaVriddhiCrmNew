import { NextResponse } from "next/server";
import { requirePortalStudent } from "@/lib/portal/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const { data, error } = await admin
    .from("payments")
    .select("id,amount,currency,status,due_date,paid_date,reference,application_id,created_at")
    .eq("student_id", student.studentId)
    .eq("organization_id", student.organizationId)
    .order("created_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const outstanding = rows.filter((p) => !["paid","success"].includes(String(p.status).toLowerCase())).reduce((s,p)=>s+Number(p.amount||0),0);
  return NextResponse.json({ data: rows, outstandingAmount: outstanding });
}
