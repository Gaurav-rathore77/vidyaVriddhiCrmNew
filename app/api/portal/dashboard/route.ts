import { NextResponse } from "next/server";
import { requirePortalStudent } from "@/lib/portal/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const org = student.organizationId;
  const sid = student.studentId;

  const [studentRes, appsRes, docsRes, meetingsRes, paymentsRes, notifsRes, ticketsRes] = await Promise.all([
    admin.from("students").select("id,name,email,phone,course,country,status,assigned_counselor_id").eq("id", sid).eq("organization_id", org).maybeSingle(),
    admin.from("applications").select("id,program,status,intake,stage,created_at,updated_at").eq("student_id", sid).eq("organization_id", org).order("updated_at", { ascending: false }).limit(20),
    admin.from("documents").select("id,name,type,status,application_id,storage_path,created_at,updated_at").eq("student_id", sid).eq("organization_id", org).order("updated_at", { ascending: false }).limit(50),
    admin.from("meetings").select("id,title,start_at,end_at,status,location,meeting_link,mode,counselor_user_id").eq("student_id", sid).eq("organization_id", org).gte("start_at", new Date(Date.now() - 86400000).toISOString()).order("start_at", { ascending: true }).limit(20),
    admin.from("payments").select("id,amount,currency,status,due_date,paid_date,reference,application_id,created_at").eq("student_id", sid).eq("organization_id", org).order("created_at", { ascending: false }).limit(50),
    admin.from("notifications").select("id,title,message,type,read,created_at,entity_type").eq("user_id", student.authUserId).order("created_at", { ascending: false }).limit(20),
    admin.from("support_tickets").select("id,category,priority,subject,description,status,created_at,updated_at").eq("student_id", sid).eq("organization_id", org).order("created_at", { ascending: false }).limit(50),
  ]);

  let counselor: { name: string; email: string } | null = null;
  const counselorId = (studentRes.data as { assigned_counselor_id?: string | null } | null)?.assigned_counselor_id;
  if (counselorId) {
    const { data: u } = await admin.from("users").select("full_name,email").eq("id", counselorId).maybeSingle();
    const ur = u as { full_name?: string; email?: string } | null;
    if (ur) counselor = { name: String(ur.full_name || "Counselor"), email: String(ur.email || "") };
  }

  const payments = (paymentsRes.data ?? []) as Array<Record<string, unknown>>;
  const pendingPayments = payments.filter((p) => String(p.status).toLowerCase() !== "paid" && String(p.status).toLowerCase() !== "success");
  const outstanding = pendingPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

  return NextResponse.json({
    data: {
      student: studentRes.data,
      counselor,
      applications: appsRes.data ?? [],
      documents: docsRes.data ?? [],
      meetings: meetingsRes.data ?? [],
      payments,
      pendingPayments,
      outstandingAmount: outstanding,
      notifications: notifsRes.data ?? [],
      tickets: ticketsRes.data ?? [],
    },
  });
}
