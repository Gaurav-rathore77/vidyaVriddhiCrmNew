import { NextResponse } from "next/server";
import { requirePortalStudent } from "@/lib/portal/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const { data, error } = await admin
    .from("students")
    .select("id,name,email,phone,course,country,status,assigned_counselor_id,created_at")
    .eq("id", student.studentId)
    .eq("organization_id", student.organizationId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Student record not found." }, { status: 404 });
  return NextResponse.json({ data: { ...data, portalEmail: student.email } });
}
