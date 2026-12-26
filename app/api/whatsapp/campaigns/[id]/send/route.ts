import { z } from "zod";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { createWhatsAppService } from "@/lib/whatsapp/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const isAdmin = auth.organization.role === "owner" || auth.organization.role === "admin";
  if (!isAdmin) return Response.json({ error: "Only admins can send campaigns." }, { status: 403 });
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return Response.json({ error: "Invalid campaign id." }, { status: 400 });

  const { data: campaign } = await auth.supabase.from("whatsapp_campaigns").select("*").eq("id", id).eq("organization_id", auth.organization.organizationId).maybeSingle();
  if (!campaign) return Response.json({ error: "Campaign not found." }, { status: 404 });
  if (campaign.status === "completed" || campaign.status === "cancelled") return Response.json({ error: "Campaign is not sendable." }, { status: 409 });

  const { data: recipients } = await auth.supabase
    .from("whatsapp_campaign_recipients")
    .select("id,wa_id,name,status")
    .eq("campaign_id", id)
    .eq("organization_id", auth.organization.organizationId)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(20); // controlled batch

  const batch = recipients ?? [];
  if (batch.length === 0) {
    await auth.supabase.from("whatsapp_campaigns").update({ status: "completed", completed_at: new Date().toISOString() }).eq("id", id);
    return Response.json({ data: { sent: 0, failed: 0, done: true } });
  }

  await auth.supabase.from("whatsapp_campaigns").update({ status: "running", started_at: campaign.started_at ?? new Date().toISOString() }).eq("id", id);

  const service = createWhatsAppService();
  let sent = 0; let failed = 0;

  // Build template components from simple variable map {1:"value"} or {body_1:"value"}
  const vars = (campaign.template_variables ?? {}) as Record<string, string>;
  const bodyParams = Object.entries(vars)
    .filter(([k]) => /^\d+$/.test(k) || k.startsWith("body_"))
    .sort(([a],[b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([, v]) => ({ type: "text" as const, text: String(v) }));
  const components = bodyParams.length ? [{ type: "body" as const, parameters: bodyParams }] : undefined;

  for (const r of batch) {
    try {
      const result = await service.sendTemplateMessage({
        organizationId: auth.organization.organizationId,
        accountId: campaign.whatsapp_account_id,
        to: r.wa_id,
        templateName: campaign.template_name,
        languageCode: campaign.template_language,
        components,
      });
      const providerId = result.messageId ?? null;
      await auth.supabase.from("whatsapp_campaign_recipients").update({ status: "sent", provider_message_id: providerId, sent_at: new Date().toISOString(), error_message: null }).eq("id", r.id);
      sent++;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Send failed";
      await auth.supabase.from("whatsapp_campaign_recipients").update({ status: "failed", error_message: msg }).eq("id", r.id);
      failed++;
    }
  }

  // refresh counters
  const { data: all } = await auth.supabase.from("whatsapp_campaign_recipients").select("status").eq("campaign_id", id).eq("organization_id", auth.organization.organizationId);
  const counts = { sent: 0, delivered: 0, read: 0, failed: 0, pending: 0 };
  for (const row of all ?? []) { const s = String(row.status) as keyof typeof counts; if (s in counts) counts[s]++; }
  const done = counts.pending === 0;
  await auth.supabase.from("whatsapp_campaigns").update({
    status: done ? "completed" : "running",
    sent_count: counts.sent,
    delivered_count: counts.delivered,
    read_count: counts.read,
    failed_count: counts.failed,
    completed_at: done ? new Date().toISOString() : null,
  }).eq("id", id);

  return Response.json({ data: { sent, failed, done, counts } });
}
