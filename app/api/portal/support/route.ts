import { NextResponse } from "next/server";
import { requirePortalStudent } from "@/lib/portal/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const { data, error } = await admin
    .from("support_tickets")
    .select("id,category,priority,subject,description,status,created_at,updated_at")
    .eq("student_id", student.studentId)
    .eq("organization_id", student.organizationId)
    .order("created_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const body = await request.json().catch(() => ({} as Record<string, unknown>)) as Record<string, unknown>;
  const subject = String(body.subject || "").trim();
  if (!subject) return NextResponse.json({ error: "Subject is required." }, { status: 400 });
  const { data, error } = await admin.from("support_tickets").insert({
    organization_id: student.organizationId,
    student_id: student.studentId,
    created_by_auth_user_id: student.authUserId,
    category: String(body.category || "General"),
    priority: ["Low","Medium","High","Urgent"].includes(String(body.priority)) ? String(body.priority) : "Medium",
    subject,
    description: body.description ? String(body.description) : null,
    status: "open",
  }).select("*").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data }, { status: 201 });
}
