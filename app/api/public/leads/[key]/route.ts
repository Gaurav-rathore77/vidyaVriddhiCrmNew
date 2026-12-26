import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function normPhone(v: string) { return v.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, ""); }
function normEmail(v: string) { return v.trim().toLowerCase(); }

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
export async function OPTIONS() { return new Response(null, { status: 204, headers: cors }); }

export async function POST(request: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = checkRateLimit({ key: `lead-capture:${key}:${ip}`, limit: 30, windowMs: 10 * 60 * 1000 });
  if (!rl.allowed) {
    const limited = rateLimitResponse(rl);
    return new Response(limited.body, { status: limited.status, headers: { ...Object.fromEntries(limited.headers.entries()), ...cors } });
  }

  const admin = createWhatsAppAdminClient();
  const { data: form } = await admin.from("lead_capture_forms").select("*").eq("public_key", key).eq("is_active", true).maybeSingle();
  if (!form) return Response.json({ error: "Form not found." }, { status: 404, headers: cors });

  const body = await request.json().catch(() => ({} as Record<string, unknown>));
  const payload = (body && typeof body === "object") ? body as Record<string, unknown> : {};
  const name = String(payload.full_name ?? payload.name ?? "").trim();
  const phone = normPhone(String(payload.phone ?? payload.mobile ?? ""));
  const email = normEmail(String(payload.email ?? ""));
  if (!name || !phone) {
    await admin.from("lead_capture_submissions").insert({ organization_id: form.organization_id, form_id: form.id, source_type: "form", payload_json: payload, status: "failed", error_message: "Missing name or phone" });
    return Response.json({ error: "Name and phone are required." }, { status: 400, headers: cors });
  }

  // duplicate detection by phone/email within org
  let existingId: string | null = null;
  const { data: existingByPhone } = await admin.from("leads").select("id").eq("organization_id", form.organization_id).eq("phone", phone).maybeSingle();
  if (existingByPhone?.id) existingId = existingByPhone.id;
  if (!existingId && email) {
    const { data: existingByEmail } = await admin.from("leads").select("id").eq("organization_id", form.organization_id).ilike("email", email).maybeSingle();
    if (existingByEmail?.id) existingId = existingByEmail.id;
  }

  if (existingId) {
    await admin.from("lead_capture_submissions").insert({ organization_id: form.organization_id, form_id: form.id, source_type: "form", payload_json: payload, lead_id: existingId, status: "duplicate" });
    return Response.json({ ok: true, duplicate: true, leadId: existingId }, { headers: cors });
  }

  const leadRow = {
    organization_id: form.organization_id,
    full_name: name,
    phone,
    email: email || null,
    source: String(payload.source ?? form.default_source ?? "Website"),
    counselor_name: String(payload.counselor_name ?? form.default_counselor_name ?? ""),
    status: "New",
    priority: "Warm",
    preferred_destination: String(payload.preferred_destination ?? payload.destination ?? ""),
    budget: payload.budget ? Number(payload.budget) : null,
    course_interest: String(payload.course_interest ?? payload.course ?? ""),
    country_preference: String(payload.country_preference ?? payload.country ?? ""),
    captured_via: "public_form",
    external_ref: String(payload.external_ref ?? ""),
  };

  const { data: lead, error } = await admin.from("leads").insert(leadRow).select("id").single();
  if (error) {
    await admin.from("lead_capture_submissions").insert({ organization_id: form.organization_id, form_id: form.id, source_type: "form", payload_json: payload, status: "failed", error_message: error.message });
    return Response.json({ error: "Could not save enquiry." }, { status: 500, headers: cors });
  }

  await admin.from("lead_capture_submissions").insert({ organization_id: form.organization_id, form_id: form.id, source_type: "form", payload_json: payload, lead_id: lead.id, status: "processed" });
  return Response.json({ ok: true, leadId: lead.id }, { status: 201, headers: cors });
}
