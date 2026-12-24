import type { NextRequest } from "next/server";
import { z } from "zod";
import { mapMessage, type MessageRow } from "@/lib/inbox/server-data";
import { emitConversationUpdated, emitNewMessage } from "@/lib/realtime/whatsapp-emitter";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";
import {
  enforceOutboundPolicy,
  loadOutboundConversationContext,
} from "@/lib/whatsapp/outbound-guard";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { createWhatsAppService } from "@/lib/whatsapp/service";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type FailedMessage = {
  id: string;
  organization_id: string;
  conversation_id: string;
  direction: string;
  status: string;
  whatsapp_message_id: string | null;
  message_type: string;
  content: Record<string, unknown> | null;
  error_details: Record<string, unknown> | null;
  sender_user_id: string | null;
};

const AMBIGUOUS_CODES = new Set(["TIMEOUT", "NETWORK_ERROR", "MESSAGE_ACCEPTED_NOT_SAVED"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(
  _request: NextRequest,
  context: RouteContext<"/api/whatsapp/messages/[id]/retry">,
) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const rate = checkRateLimit({
    key: `whatsapp-retry:${auth.organization.organizationId}:${auth.user.id}`,
    limit: 20,
    windowMs: 60_000,
  });
  if (!rate.allowed) return rateLimitResponse(rate);

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "A valid message id is required." }, { status: 400 });
  }
  const organizationId = auth.organization.organizationId;
  const { data: message, error: messageError } = await auth.supabase
    .from("whatsapp_messages")
    .select("id, organization_id, conversation_id, direction, status, whatsapp_message_id, message_type, content, error_details, sender_user_id")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle<FailedMessage>();
  if (messageError) {
    console.error("Failed to load the WhatsApp message for retry.", messageError);
    return Response.json({ error: "Could not load the WhatsApp message." }, { status: 500 });
  }
  if (!message) return Response.json({ error: "WhatsApp message not found." }, { status: 404 });
  if (message.direction !== "outbound") {
    return Response.json({ error: "Only outbound messages can be retried." }, { status: 400 });
  }
  if (message.status !== "failed") {
    return Response.json({ error: "Only failed messages can be retried." }, { status: 409 });
  }
  if (message.whatsapp_message_id) {
    return Response.json(
      { error: "Meta already assigned a message ID. Do not resend this message." },
      { status: 409 },
    );
  }
  const previousCode = typeof message.error_details?.code === "string"
    ? message.error_details.code
    : null;
  if (previousCode && AMBIGUOUS_CODES.has(previousCode)) {
    return Response.json(
      {
        error: "The previous attempt may have reached Meta. Verify it in WhatsApp Manager before resending.",
        code: "AMBIGUOUS_SEND_OUTCOME",
      },
      { status: 409 },
    );
  }
  if (message.message_type !== "text" && message.message_type !== "template") {
    return Response.json(
      { error: "Media messages must be resent from the composer." },
      { status: 400 },
    );
  }

  const loaded = await loadOutboundConversationContext(
    auth.supabase,
    organizationId,
    message.conversation_id,
  );
  if (!loaded.ok) return loaded.response;
  const { conversation, contact } = loaded.value;

  let templateApproved = false;
  let templateName: string | null = null;
  let templateLanguage: string | null = null;
  let templateComponents: Record<string, unknown>[] | undefined;
  let text: string | null = null;

  if (message.message_type === "template") {
    const template = isRecord(message.content?.template) ? message.content.template : null;
    templateName = typeof template?.name === "string" ? template.name : null;
    templateLanguage = typeof template?.language === "string" ? template.language : null;
    templateComponents = Array.isArray(template?.components)
      ? template.components as Record<string, unknown>[]
      : undefined;
    if (!templateName || !templateLanguage) {
      return Response.json({ error: "The stored template content is invalid." }, { status: 400 });
    }
    const { data: localTemplate, error: templateError } = await auth.supabase
      .from("whatsapp_templates")
      .select("id, approval_status")
      .eq("organization_id", organizationId)
      .eq("whatsapp_account_id", conversation.whatsapp_account_id)
      .eq("template_name", templateName)
      .eq("language", templateLanguage)
      .maybeSingle<{ id: string; approval_status: string }>();
    if (templateError) {
      console.error("Failed to verify the WhatsApp template for retry.", templateError);
      return Response.json({ error: "Could not verify the WhatsApp template." }, { status: 500 });
    }
    templateApproved = localTemplate?.approval_status === "approved";
    if (!templateApproved) {
      return Response.json({ error: "The template is no longer approved." }, { status: 400 });
    }
  } else {
    text = typeof message.content?.text === "string" ? message.content.text : null;
    if (!text) return Response.json({ error: "The stored message text is invalid." }, { status: 400 });
  }

  const policyResponse = enforceOutboundPolicy({
    kind: message.message_type === "template" ? "template" : "text",
    context: loaded.value,
    templateApproved,
  });
  if (policyResponse) return policyResponse;

  const admin = createWhatsAppAdminClient();
  const { error: queueError } = await admin
    .from("whatsapp_messages")
    .update({ status: "queued", error_details: null })
    .eq("id", message.id)
    .eq("organization_id", organizationId);
  if (queueError) {
    console.error("Failed to re-queue the WhatsApp message.", queueError);
    return Response.json({ error: "Could not re-queue the WhatsApp message." }, { status: 500 });
  }

  try {
    const service = createWhatsAppService();
    const result = message.message_type === "template"
      ? await service.sendTemplateMessage({
        organizationId,
        accountId: conversation.whatsapp_account_id,
        to: contact.wa_id,
        templateName: templateName!,
        languageCode: templateLanguage!,
        components: templateComponents,
      })
      : await service.sendTextMessage({
        organizationId,
        accountId: conversation.whatsapp_account_id,
        to: contact.wa_id,
        text: text!,
      });

    const { data: saved, error: saveError } = await admin
      .from("whatsapp_messages")
      .update({ whatsapp_message_id: result.messageId, status: "sent", error_details: null })
      .eq("id", message.id)
      .eq("organization_id", organizationId)
      .select("id, whatsapp_message_id, direction, message_type, content, media_id, media_storage_path, media_mime_type, media_filename, media_size, media_status, media_error, status, message_timestamp, error_details, sender_user_id, created_at")
      .single<MessageRow>();
    if (saveError || !saved) {
      console.error("Retried WhatsApp message was accepted but not saved.", saveError);
      return Response.json(
        {
          error: "Meta accepted the retry, but the CRM could not save its message ID. Do not retry blindly.",
          code: "MESSAGE_ACCEPTED_NOT_SAVED",
          metaMessageId: result.messageId,
        },
        { status: 500 },
      );
    }

    const preview = message.message_type === "template"
      ? `Template · ${templateName}`
      : (text ?? "").slice(0, 300);
    await admin
      .from("whatsapp_conversations")
      .update({
        last_message_at: result.acceptedAt,
        last_message_preview: preview.slice(0, 300),
        last_message_direction: "outbound",
      })
      .eq("id", conversation.id)
      .eq("organization_id", organizationId);

    emitNewMessage({ organizationId, conversationId: conversation.id, message: mapMessage(saved) });
    emitConversationUpdated({
      organizationId,
      conversationId: conversation.id,
      lastMessageAt: result.acceptedAt,
      lastMessagePreview: preview.slice(0, 300),
      lastMessageDirection: "outbound",
    });

    return Response.json({
      data: mapMessage(saved),
      deliveryNote: "Meta accepted the retry. Delivery and read statuses come from the webhook.",
    });
  } catch (error) {
    const apiError = error instanceof WhatsAppApiError
      ? error
      : new WhatsAppApiError("Could not retry the WhatsApp message.", {
        code: "WHATSAPP_RETRY_FAILED",
        cause: error,
      });
    await admin
      .from("whatsapp_messages")
      .update({ status: "failed", error_details: apiError.toSafeJSON() })
      .eq("id", message.id)
      .eq("organization_id", organizationId);
    return whatsAppErrorResponse(apiError);
  }
}
