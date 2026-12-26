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
  const { data, error: qErr } = await supabase.from("email_messages").select("*").eq("organization_id", active.organization.organizationId).order("created_at", { ascending: false }).limit(200);
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });
  return Response.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  const body = await request.json().catch(() => ({} as Record<string, unknown>)) as Record<string, unknown>;
  const to = String(body.to_email ?? body.to ?? "").trim();
  const subject = String(body.subject ?? "").trim();
  if (!to || !subject) return Response.json({ error: "to_email and subject are required" }, { status: 400 });

  // No fake send: if no provider configured, store as queued/not configured.
  const providerConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
  const status = providerConfigured ? "queued" : "queued";
  const { data, error: insErr } = await supabase.from("email_messages").insert({
    organization_id: active.organization.organizationId,
    to_email: to,
    subject,
    body_html: body.body_html ? String(body.body_html) : null,
    body_text: body.body_text ? String(body.body_text) : null,
    status,
    provider: providerConfigured ? "smtp" : "not_configured",
    error_message: providerConfigured ? null : "Email provider not configured. Set SMTP_* env vars to enable sending.",
    lead_id: body.lead_id || null,
    student_id: body.student_id || null,
    created_by: user.id,
    scheduled_at: body.scheduled_at || null,
  }).select("*").single();
  if (insErr) return Response.json({ error: insErr.message }, { status: 500 });
  return Response.json({ data, providerConfigured }, { status: 201 });
}
