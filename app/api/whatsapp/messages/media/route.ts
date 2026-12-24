import { z } from "zod";
import { mapMessage, type MessageRow } from "@/lib/inbox/server-data";
import { emitConversationUpdated, emitNewMessage } from "@/lib/realtime/whatsapp-emitter";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";
import { validateOutgoingMedia, WhatsAppMediaError } from "@/lib/whatsapp/media";
import { uploadWhatsAppMedia, whatsAppMediaPath } from "@/lib/whatsapp/media-storage";
import {
  enforceOutboundPolicy,
  loadOutboundConversationContext,
} from "@/lib/whatsapp/outbound-guard";
import { createWhatsAppService } from "@/lib/whatsapp/service";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 105 * 1024 * 1024;

export async function POST(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return Response.json({ error: "The uploaded file is too large." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Expected a multipart form upload." }, { status: 400 });
  }

  const conversationId = form.get("conversationId");
  if (typeof conversationId !== "string" || !z.string().uuid().safeParse(conversationId).success) {
    return Response.json({ error: "A valid conversation id is required." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "A media file is required." }, { status: 400 });
  }
  const captionValue = form.get("caption");
  const caption = typeof captionValue === "string" ? captionValue.trim().slice(0, 1024) : "";

  const bytes = new Uint8Array(await file.arrayBuffer());
  let validated;
  try {
    validated = validateOutgoingMedia({
      bytes,
      mimeType: file.type,
      fileName: file.name,
    });
  } catch (error) {
    if (error instanceof WhatsAppMediaError) {
      return Response.json({ error: error.message, code: error.code }, { status: 400 });
    }
    throw error;
  }

  const organizationId = auth.organization.organizationId;
  const rate = checkRateLimit({
    key: `whatsapp-media-send:${organizationId}:${auth.user.id}`,
    limit: 20,
    windowMs: 60_000,
  });
  if (!rate.allowed) return rateLimitResponse(rate);

  const loaded = await loadOutboundConversationContext(
    auth.supabase,
    organizationId,
    conversationId,
  );
  if (!loaded.ok) return loaded.response;
  const { conversation, contact } = loaded.value;

  const policyResponse = enforceOutboundPolicy({ kind: "media", context: loaded.value });
  if (policyResponse) return policyResponse;

  const admin = createWhatsAppAdminClient();
  const timestamp = new Date().toISOString();
  const preview = `${validated.kind} message${caption ? `: ${caption}` : ""}`.slice(0, 300);

  const { data: queued, error: insertError } = await admin
    .from("whatsapp_messages")
    .insert({
      organization_id: organizationId,
      conversation_id: conversation.id,
      direction: "outbound",
      message_type: validated.kind,
      content: {
        media: {
          type: validated.kind,
          mimeType: validated.mimeType,
          filename: validated.fileName,
          caption: caption || null,
        },
      },
      media_mime_type: validated.mimeType,
      media_filename: validated.fileName,
      media_size: validated.size,
      media_status: "pending",
      status: "queued",
      message_timestamp: timestamp,
      sender_user_id: auth.user.id,
    })
    .select("id")
    .single<{ id: string }>();
  if (insertError || !queued) {
    console.error("Failed to queue the WhatsApp media message.", insertError);
    return Response.json({ error: "Could not queue the WhatsApp media message." }, { status: 500 });
  }

  const storagePath = whatsAppMediaPath({
    organizationId,
    direction: "outgoing",
    conversationId: conversation.id,
    messageId: queued.id,
    fileName: validated.fileName,
  });
  try {
    await uploadWhatsAppMedia(admin, {
      path: storagePath,
      bytes,
      mimeType: validated.mimeType,
    });
  } catch (error) {
    const code = error instanceof WhatsAppMediaError ? error.code : "MEDIA_STORAGE_FAILED";
    await admin
      .from("whatsapp_messages")
      .update({ media_status: "failed", media_error: code, status: "failed" })
      .eq("id", queued.id)
      .eq("organization_id", organizationId);
    return Response.json({ error: "Could not store the media file.", code }, { status: 500 });
  }

  try {
    const service = createWhatsAppService();
    const uploaded = await service.uploadMedia({
      organizationId,
      accountId: conversation.whatsapp_account_id,
      bytes,
      mimeType: validated.mimeType,
      fileName: validated.fileName,
    });
    const result = await service.sendMediaMessage({
      organizationId,
      accountId: conversation.whatsapp_account_id,
      to: contact.wa_id,
      mediaType: validated.kind,
      mediaId: uploaded.mediaId,
      caption: caption || undefined,
      filename: validated.kind === "document" ? validated.fileName : undefined,
    });

    const { data: saved, error: updateError } = await admin
      .from("whatsapp_messages")
      .update({
        whatsapp_message_id: result.messageId,
        media_id: uploaded.mediaId,
        media_storage_path: storagePath,
        media_status: "stored",
        media_error: null,
        status: "sent",
        error_details: null,
      })
      .eq("id", queued.id)
      .eq("organization_id", organizationId)
      .select("id, whatsapp_message_id, direction, message_type, content, media_id, media_storage_path, media_mime_type, media_filename, media_size, media_status, media_error, status, message_timestamp, error_details, sender_user_id, created_at")
      .single<MessageRow>();
    if (updateError || !saved) {
      console.error("Meta accepted media but the CRM could not save it.", updateError);
      return Response.json(
        {
          error: "Meta accepted the media message, but the CRM could not save its message ID. Do not resend blindly.",
          code: "MESSAGE_ACCEPTED_NOT_SAVED",
          metaMessageId: result.messageId,
        },
        { status: 500 },
      );
    }

    const { error: conversationError } = await admin
      .from("whatsapp_conversations")
      .update({
        last_message_at: result.acceptedAt,
        last_message_preview: preview,
        last_message_direction: "outbound",
      })
      .eq("id", conversation.id)
      .eq("organization_id", organizationId);
    if (conversationError) {
      console.error("Failed to update the WhatsApp conversation preview.", conversationError);
    }

    emitNewMessage({
      organizationId,
      conversationId: conversation.id,
      message: mapMessage(saved),
    });
    if (!conversationError) {
      emitConversationUpdated({
        organizationId,
        conversationId: conversation.id,
        lastMessageAt: result.acceptedAt,
        lastMessagePreview: preview,
        lastMessageDirection: "outbound",
      });
    }

    return Response.json(
      {
        data: mapMessage(saved),
        deliveryNote: "Meta accepted the media. Delivery and read statuses arrive through the webhook.",
      },
      { status: 201 },
    );
  } catch (error) {
    const apiError = error instanceof WhatsAppApiError
      ? error
      : new WhatsAppApiError("Could not send the WhatsApp media message.", {
        code: "WHATSAPP_MEDIA_SEND_FAILED",
        cause: error,
      });
    await admin
      .from("whatsapp_messages")
      .update({
        status: "failed",
        media_status: "stored",
        media_error: apiError.code,
        error_details: apiError.toSafeJSON(),
      })
      .eq("id", queued.id)
      .eq("organization_id", organizationId);
    return whatsAppErrorResponse(apiError);
  }
}
