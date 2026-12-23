import { after } from "next/server";
import { getWhatsAppConfig } from "@/lib/whatsapp/config";
import { sha256Hex } from "@/lib/whatsapp/crypto";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";
import { whatsappLogger } from "@/lib/whatsapp/logger";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import {
  extractWebhookEvents,
  persistWhatsAppWebhookEvents,
  processPersistedWhatsAppWebhookEvent,
  verifyMetaWebhookSignature,
  verifyWebhookChallenge,
} from "@/lib/whatsapp/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_WEBHOOK_BYTES = 1_000_000;

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String(error.code).slice(0, 64);
  }
  return "WEBHOOK_PROCESSING_FAILED";
}

/** Meta webhook verification challenge. */
export async function GET(request: Request) {
  let config;
  try {
    config = getWhatsAppConfig();
  } catch (error) {
    return whatsAppErrorResponse(error);
  }

  const url = new URL(request.url);
  const result = verifyWebhookChallenge({
    mode: url.searchParams.get("hub.mode"),
    token: url.searchParams.get("hub.verify_token") ?? "",
    challenge: url.searchParams.get("hub.challenge") ?? "",
    verifyToken: config.webhookVerifyToken,
  });
  if (!result.ok) return new Response("Forbidden", { status: 403 });

  return new Response(result.challenge, {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/**
 * Accepts a signed Meta event, persists it durably, then returns 200. Heavy
 * processing runs in after() so Meta gets a fast acknowledgement.
 */
export async function POST(request: Request) {
  let config;
  try {
    config = getWhatsAppConfig();
  } catch (error) {
    return whatsAppErrorResponse(error);
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
    return new Response("Payload too large", { status: 413 });
  }

  const signature = request.headers.get("x-hub-signature-256");
  if (!verifyMetaWebhookSignature(rawBody, signature, config.appSecret)) {
    return new Response("Invalid signature", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const events = extractWebhookEvents(payload, sha256Hex(rawBody));
  if (events.length === 0) {
    return Response.json({ received: true, accepted: 0, duplicates: 0, ignored: 0 });
  }

  const admin = createWhatsAppAdminClient();
  let persisted;
  try {
    persisted = await persistWhatsAppWebhookEvents(admin, events);
  } catch (error) {
    whatsappLogger.error("webhook_persistence_failed", { code: errorCode(error) });
    // Ask Meta to retry: the same event keys are idempotent on the next delivery.
    return Response.json({ error: "Could not persist the WhatsApp webhook event." }, { status: 500 });
  }

  const eventKeys = events.map((event) => event.eventKey);
  after(async () => {
    try {
      const processingAdmin = createWhatsAppAdminClient();
      for (const eventKey of eventKeys) {
        try {
          await processPersistedWhatsAppWebhookEvent(processingAdmin, eventKey);
        } catch (error) {
          whatsappLogger.error("webhook_async_processing_failed", { code: errorCode(error) });
        }
      }
    } catch (error) {
      whatsappLogger.error("webhook_async_setup_failed", { code: errorCode(error) });
    }
  });

  return Response.json({
    received: true,
    accepted: persisted.accepted,
    duplicates: persisted.duplicates,
    ignored: persisted.ignored,
  });
}
