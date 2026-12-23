import { getActiveOrganization } from "@/lib/crm/server-organization";
import { createClient } from "@/lib/supabase/server";
import { whatsappLogger } from "@/lib/whatsapp/logger";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import { retryFailedWhatsAppWebhookEvents } from "@/lib/whatsapp/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Retries failed/stale webhook events for the active organization. */
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) {
    return Response.json(
      { error: "Supabase is not configured.", code: "SUPABASE_NOT_CONFIGURED" },
      { status: 503 },
    );
  }
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return Response.json({ error: "Sign in to recover webhook events.", code: "UNAUTHENTICATED" }, { status: 401 });
  }
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) {
    return Response.json({ error: active.error, code: active.code }, { status: active.status });
  }
  if (active.organization.role !== "owner" && active.organization.role !== "admin") {
    return Response.json(
      { error: "Only workspace owners and admins can recover WhatsApp webhook events." },
      { status: 403 },
    );
  }

  const requestedLimit = Number(new URL(request.url).searchParams.get("limit") ?? 25);
  const limit = Number.isFinite(requestedLimit) ? requestedLimit : 25;

  try {
    const admin = createWhatsAppAdminClient();
    const result = await retryFailedWhatsAppWebhookEvents(admin, {
      organizationId: active.organization.organizationId,
      limit,
    });
    return Response.json({ data: result });
  } catch (error) {
    whatsappLogger.error("webhook_recovery_failed", {
      organizationId: active.organization.organizationId,
      code: typeof error === "object" && error !== null && "code" in error
        ? String(error.code).slice(0, 64)
        : "WEBHOOK_RECOVERY_FAILED",
    });
    return Response.json({ error: "Could not recover WhatsApp webhook events." }, { status: 500 });
  }
}
