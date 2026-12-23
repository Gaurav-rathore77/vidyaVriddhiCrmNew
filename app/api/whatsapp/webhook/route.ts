import { getWhatsAppConfig } from "@/lib/whatsapp/config";
import { sha256Hex, timingSafeEqualText } from "@/lib/whatsapp/crypto";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { whatsappLogger } from "@/lib/whatsapp/logger";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import {
  extractWebhookEvents,
  processWhatsAppWebhookEvent,
  verifyMetaWebhookSignature,
} from "@/lib/whatsapp/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_WEBHOOK_BYTES = 1_000_000;

function configErrorResponse(error: unknown): Response | null {
  if (error instanceof WhatsAppApiError) {
    return Response.json(error.toSafeJSON(), { status: 503 });
  }
  return null;
}

/** Meta webhook verification challenge. */
export async function GET(request: Request) {
  let config;
  try {
    config = getWhatsAppConfig();
  } catch (error) {
    const response = configErrorResponse(error);
    if (response) return response;
    throw error;
  }

  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge") ?? "";

  if (mode === "subscribe" && timingSafeEqualText(token, config.webhookVerifyToken)) {
    return new Response(challenge, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response("Forbidden", { status: 403 });
}

/** Signed Meta webhook receiver for messages, statuses and errors. */
export async function POST(request: Request) {
  let config;
  try {
    config = getWhatsAppConfig();
  } catch (error) {
    const response = configErrorResponse(error);
    if (response) return response;
    throw error;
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
    return Response.json({ received: true, processed: 0, failed: 0 });
  }

  const admin = createWhatsAppAdminClient();
  let failed = 0;
  for (const event of events) {
    try {
      await processWhatsAppWebhookEvent(admin, event);
    } catch (error) {
      failed += 1;
      whatsappLogger.error("webhook_event_failed", {
        eventType: event.eventType,
        code: error instanceof WhatsAppApiError
          ? error.code
          : typeof error === "object" && error !== null && "code" in error
            ? String(error.code)
            : "WEBHOOK_PROCESSING_FAILED",
      });
    }
  }

  // Return 200 once events are durably recorded; failed events stay marked in
  // whatsapp_webhook_events for a controlled retry instead of a Meta retry storm.
  return Response.json({ received: true, processed: events.length - failed, failed });
}
