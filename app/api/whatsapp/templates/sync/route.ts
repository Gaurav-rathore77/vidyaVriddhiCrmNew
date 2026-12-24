import { z } from "zod";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { createWhatsAppService } from "@/lib/whatsapp/service";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import {
  mapMetaTemplateStatus,
  normalizeTemplateCategory,
} from "@/lib/whatsapp/template-status";
import type { MetaMessageTemplate } from "@/lib/whatsapp/types";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({ accountId: z.string().uuid() }).strict();

function qualityText(value: unknown): string | null {
  if (typeof value === "string") return value.slice(0, 120);
  if (value && typeof value === "object" && "score" in value) {
    return String((value as { score: unknown }).score).slice(0, 120);
  }
  return value === undefined || value === null ? null : JSON.stringify(value).slice(0, 120);
}

/** Pulls templates from Meta and reconciles local approval state. */
export async function POST(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  if (auth.organization.role !== "owner" && auth.organization.role !== "admin") {
    return Response.json({ error: "Only workspace owners and admins can sync templates." }, { status: 403 });
  }
  const rate = checkRateLimit({
    key: `whatsapp-template-sync:${auth.organization.organizationId}:${auth.user.id}`,
    limit: 5,
    windowMs: 10 * 60_000,
  });
  if (!rate.allowed) return rateLimitResponse(rate);

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const validation = requestSchema.safeParse(input);
  if (!validation.success) {
    return Response.json({ error: "A valid WhatsApp account id is required." }, { status: 400 });
  }

  const organizationId = auth.organization.organizationId;
  const accountId = validation.data.accountId;
  const { data: account, error: accountError } = await auth.supabase
    .from("whatsapp_accounts")
    .select("id")
    .eq("id", accountId)
    .eq("organization_id", organizationId)
    .maybeSingle<{ id: string }>();
  if (accountError) {
    console.error("Failed to verify the WhatsApp account for template sync.", accountError);
    return Response.json({ error: "Could not verify the WhatsApp account." }, { status: 500 });
  }
  if (!account) {
    return Response.json({ error: "WhatsApp account not found." }, { status: 404 });
  }

  let templates: MetaMessageTemplate[];
  try {
    const service = createWhatsAppService();
    templates = await service.listMessageTemplates({ organizationId, accountId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not fetch Meta templates.";
    return Response.json({ error: message, code: "TEMPLATE_SYNC_FAILED" }, { status: 502 });
  }

  const admin = createWhatsAppAdminClient();
  const counts = { synced: 0, approved: 0, pending: 0, rejected: 0, paused: 0, disabled: 0 };
  const syncedAt = new Date().toISOString();

  for (const template of templates) {
    if (!template.id || !template.name || !template.language) continue;
    const approvalStatus = mapMetaTemplateStatus(template.status);
    const { error } = await admin
      .from("whatsapp_templates")
      .upsert({
        organization_id: organizationId,
        whatsapp_account_id: accountId,
        meta_template_id: template.id,
        template_name: template.name,
        language: template.language,
        category: normalizeTemplateCategory(template.category),
        approval_status: approvalStatus,
        components: template.components ?? [],
        quality_score: qualityText(template.quality_score),
        rejected_reason: template.rejected_reason ?? null,
        last_synced_at: syncedAt,
      }, {
        onConflict: "organization_id,whatsapp_account_id,template_name,language",
      });
    if (error) {
      console.error("Failed to upsert a WhatsApp template.", error);
      return Response.json({ error: "Could not save synced WhatsApp templates." }, { status: 500 });
    }
    counts.synced += 1;
    counts[approvalStatus] += 1;
  }

  return Response.json({ data: { ...counts, syncedAt } });
}
