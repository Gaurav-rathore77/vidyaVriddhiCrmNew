import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function pdfEscape(text: string) {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/[^\x20-\x7E]/g, " ");
}

function buildSimplePdf(lines: string[]) {
  const contentLines: string[] = ["BT", "/F1 11 Tf", "50 780 Td"];
  lines.forEach((line, i) => {
    if (i === 0) contentLines.push(`(${pdfEscape(line)}) Tj`);
    else contentLines.push(`0 -18 Td (${pdfEscape(line)}) Tj`);
  });
  contentLines.push("ET");
  const stream = contentLines.join("\n");
  const objects: string[] = [];
  objects.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n");
  objects.push("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n");
  objects.push("3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >> endobj\n");
  objects.push(`4 0 obj << /Length ${Buffer.byteLength(stream, "utf8")} >> stream\n${stream}\nendstream endobj\n`);
  objects.push("5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n");
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) { offsets.push(Buffer.byteLength(pdf, "utf8")); pdf += obj; }
  const xrefPos = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer << /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, "utf8");
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  if (!supabase) return new Response("Supabase is not configured.", { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return new Response("Unauthorized", { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return new Response(active.error, { status: active.status });
  const { id } = await ctx.params;

  const { data: payment } = await supabase.from("payments").select("*").eq("id", id).eq("organization_id", active.organization.organizationId).maybeSingle();
  if (!payment) return new Response("Payment not found", { status: 404 });

  const { data: billing } = await supabase.from("organization_billing_settings").select("*").eq("organization_id", active.organization.organizationId).maybeSingle();
  const orgName = billing?.legal_name || active.organization.organizationName || "VidyaVriddhi";
  const amount = Number(payment.amount ?? 0);
  const taxRate = billing?.gst_registered ? Number(billing.tax_rate ?? 0) : 0;
  const tax = +(amount * taxRate / 100).toFixed(2);
  const total = +(amount + tax).toFixed(2);
  const receiptNo = payment.receipt_number || `RCPT-${String(payment.id).slice(0, 8).toUpperCase()}`;
  const date = payment.created_at ? new Date(payment.created_at).toLocaleDateString() : new Date().toLocaleDateString();

  const lines = [
    `${orgName} - Payment Receipt`,
    `Receipt No: ${receiptNo}    Date: ${date}`,
    billing?.address ? `Address: ${billing.address}` : "",
    billing?.gst_registered && billing?.gstin ? `GSTIN: ${billing.gstin}` : "GST: Not configured / not applicable",
    "------------------------------------------------------------",
    `Student: ${payment.student_name ?? ""}`,
    `Fee Type: ${payment.fee_type ?? ""}`,
    `Payment Method: ${payment.payment_method ?? "-"}`,
    `Transaction Ref: ${payment.transaction_reference ?? "-"}`,
    `Status: ${payment.status ?? ""}`,
    "------------------------------------------------------------",
    `Amount: INR ${amount.toFixed(2)}`,
    ...(taxRate > 0 ? [`GST (${taxRate}%): INR ${tax.toFixed(2)}`] : []),
    `Total: INR ${total.toFixed(2)}`,
    "",
    `This is a system-generated receipt from ${orgName}.`,
  ].filter((l) => l !== null);

  const pdf = buildSimplePdf(lines);
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="receipt-${receiptNo}.pdf"`,
    },
  });
}
