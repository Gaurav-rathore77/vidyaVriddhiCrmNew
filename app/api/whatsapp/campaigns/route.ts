import { z } from "zod";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  whatsappAccountId: z.string().uuid(),
  audienceType: z.enum(["leads", "students", "manual"]),
  audienceFilter: z.record(z.string(), z.unknown()).optional().default({}),
  templateName: z.string().trim().min(1),
  templateLanguage: z.string().trim().min(1),
  templateVariables: z.record(z.string(), z.unknown()).optional().default({}),
});

export async function GET() {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const { data, error } = await auth.supabase
    .from("whatsapp_campaigns")
    .select("*, whatsapp_accounts(display_phone_number, verified_name)")
    .eq("organization_id", auth.organization.organizationId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return Response.json({ error: "Could not load campaigns." }, { status: 500 });
  return Response.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const isAdmin = auth.organization.role === "owner" || auth.organization.role === "admin";
  if (!isAdmin) return Response.json({ error: "Only admins can create campaigns." }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid campaign.", details: parsed.error.flatten() }, { status: 400 });
  const p = parsed.data;

  // verify account belongs to org
  const { data: account } = await auth.supabase.from("whatsapp_accounts").select("id").eq("id", p.whatsappAccountId).eq("organization_id", auth.organization.organizationId).maybeSingle();
  if (!account) return Response.json({ error: "WhatsApp account not found." }, { status: 404 });

  // verify approved template exists for account
  const { data: tpl } = await auth.supabase.from("whatsapp_templates").select("id,template_name,language,approval_status").eq("organization_id", auth.organization.organizationId).eq("whatsapp_account_id", p.whatsappAccountId).eq("template_name", p.templateName).eq("language", p.templateLanguage).maybeSingle();
  if (!tpl || tpl.approval_status !== "approved") return Response.json({ error: "Approved template not found for this account." }, { status: 400 });

  const { data: campaign, error } = await auth.supabase.from("whatsapp_campaigns").insert({
    organization_id: auth.organization.organizationId,
    whatsapp_account_id: p.whatsappAccountId,
    name: p.name,
    audience_type: p.audienceType,
    audience_filter: p.audienceFilter,
    template_name: p.templateName,
    template_language: p.templateLanguage,
    template_variables: p.templateVariables,
    created_by: auth.user.id,
    status: "draft",
  }).select("*").single();
  if (error || !campaign) return Response.json({ error: "Could not create campaign." }, { status: 500 });

  // Build recipients from audience (basic filters)
  type Recip = { organization_id: string; campaign_id: string; lead_id?: string|null; student_id?: string|null; wa_id: string; name?: string|null; status: string; skip_reason?: string|null };
  const recipients: Recip[] = [];
  const filter = (p.audienceFilter ?? {}) as Record<string, string>;

  if (p.audienceType === "leads") {
    let q = auth.supabase.from("leads").select("id,full_name,phone,status,source").eq("organization_id", auth.organization.organizationId).not("phone", "is", null);
    if (filter.status) q = q.eq("status", filter.status);
    if (filter.source) q = q.eq("source", filter.source);
    const { data: leads } = await q.limit(1000);
    for (const l of leads ?? []) {
      const wa = String(l.phone || "").replace(/[^\d+]/g, "");
      if (!wa) continue;
      recipients.push({ organization_id: auth.organization.organizationId, campaign_id: campaign.id, lead_id: l.id, wa_id: wa.replace(/^\+/, ""), name: l.full_name, status: "pending" });
    }
  } else if (p.audienceType === "students") {
    let q = auth.supabase.from("students").select("id,full_name,phone,status").eq("organization_id", auth.organization.organizationId).not("phone", "is", null);
    if (filter.status) q = q.eq("status", filter.status);
    const { data: students } = await q.limit(1000);
    for (const s of students ?? []) {
      const wa = String(s.phone || "").replace(/[^\d+]/g, "").replace(/^\+/, "");
      if (!wa) continue;
      recipients.push({ organization_id: auth.organization.organizationId, campaign_id: campaign.id, student_id: s.id, wa_id: wa, name: s.full_name, status: "pending" });
    }
  }

  // Apply opt-outs/suppression
  if (recipients.length) {
    const waIds = recipients.map((r) => r.wa_id);
    const { data: optOuts } = await auth.supabase.from("whatsapp_contact_opt_outs").select("wa_id").eq("organization_id", auth.organization.organizationId).in("wa_id", waIds);
    const opted = new Set((optOuts ?? []).map((o) => o.wa_id));
    for (const r of recipients) {
      if (opted.has(r.wa_id)) { r.status = "skipped"; r.skip_reason = "opted_out"; }
    }
    // dedupe by wa_id
    const seen = new Set<string>();
    const deduped = recipients.filter((r) => { if (seen.has(r.wa_id)) return false; seen.add(r.wa_id); return true; });
    if (deduped.length) await auth.supabase.from("whatsapp_campaign_recipients").insert(deduped);
    await auth.supabase.from("whatsapp_campaigns").update({ total_count: deduped.length }).eq("id", campaign.id);
  }

  return Response.json({ data: { ...campaign, total_count: recipients.length } }, { status: 201 });
}
