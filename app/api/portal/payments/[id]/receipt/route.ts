import { requirePortalStudent } from "@/lib/portal/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function esc(s: unknown) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c] as string)); }

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return new Response("Unauthorized", { status: ctx.status });
  const { student, admin } = ctx;
  const { id } = await params;
  const { data } = await admin.from("payments").select("id,amount,currency,status,due_date,paid_date,reference,created_at").eq("id", id).eq("student_id", student.studentId).eq("organization_id", student.organizationId).maybeSingle();
  const p = data as Record<string, unknown> | null;
  if (!p) return new Response("Not found", { status: 404 });
  if (!["paid", "success"].includes(String(p.status).toLowerCase())) {
    return new Response("Receipt available only for paid payments.", { status: 400 });
  }
  const { data: stu } = await admin.from("students").select("name,email").eq("id", student.studentId).maybeSingle();
  const s = stu as Record<string, unknown> | null;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title>
  <style>body{font-family:Arial,sans-serif;margin:40px;color:#111} .box{max-width:720px;margin:0 auto;border:1px solid #ddd;padding:24px;border-radius:10px} h1{margin:0 0 8px;font-size:24px} .muted{color:#666} table{width:100%;margin-top:20px;border-collapse:collapse} td{padding:8px 0;border-bottom:1px solid #eee}</style></head>
  <body><div class="box"><h1>Payment Receipt</h1><p class="muted">VVCRM Student Portal</p>
  <table>
    <tr><td>Receipt ID</td><td>${esc(p.id)}</td></tr>
    <tr><td>Student</td><td>${esc(s?.name)} (${esc(s?.email)})</td></tr>
    <tr><td>Amount</td><td>${esc(p.currency || "INR")} ${esc(p.amount)}</td></tr>
    <tr><td>Status</td><td>${esc(p.status)}</td></tr>
    <tr><td>Paid date</td><td>${esc(p.paid_date || p.created_at)}</td></tr>
    <tr><td>Reference</td><td>${esc(p.reference || "-")}</td></tr>
  </table>
  <p class="muted" style="margin-top:20px;font-size:12px">Computer-generated receipt. For official stamped receipt contact the office.</p>
  </div><script>window.print()</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
