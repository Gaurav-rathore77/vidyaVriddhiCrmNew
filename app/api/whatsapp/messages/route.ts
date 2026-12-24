import { z } from "zod";
import { getActiveOrganization } from "@/lib/crm/server-organization";
import { mapMessage, type MessageRow } from "@/lib/inbox/server-data";
import { createClient } from "@/lib/supabase/server";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";
import {
  enforceOutboundPolicy,
  loadOutboundConversationContext,
} from "@/lib/whatsapp/outbound-guard";
import { emitConversationUpdated, emitNewMessage } from "@/lib/realtime/whatsapp-emitter";
import { createWhatsAppService } from "@/lib/whatsapp/service";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import type { SendMessageResult, WhatsAppMediaType } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const textSchema = z.object({
  type: z.literal("text"),
  conversationId: z.string().uuid(),
  text: z.string().trim().min(1).max(4096),
  previewUrl: z.boolean().optional(),
});

const templateSchema = z.object({
  type: z.literal("template"),
  conversationId: z.string().uuid(),
  templateName: z.string().trim().min(1).max(512),
  languageCode: z.string().trim().min(2).max(20),
  components: z.array(z.record(z.string(), z.unknown())).max(10).optional(),
});

const mediaSchema = z.object({
  type: z.literal("media"),
  conversationId: z.string().uuid(),
  mediaType: z.enum(["image", "document", "audio", "video", "sticker"]),
  mediaId: z.string().trim().min(1).max(256).optional(),
  link: z.string().trim().url().max(2048).optional(),
  caption: z.string().max(1024).optional(),
  filename: z.string().max(255).optional(),
});

const locationSchema = z.object({
  type: z.literal("location"),
  conversationId: z.string().uuid(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  name: z.string().trim().max(160).optional(),
  address: z.string().trim().max(500).optional(),
});

const requestSchema = z.discriminatedUnion("type", [textSchema, templateSchema, mediaSchema, locationSchema]);

async function getAuthenticatedClient() {
  const supabase = await createClient();
  if (!supabase) {
    return {
      response: Response.json(
        { error: "Supabase is not configured.", code: "SUPABASE_NOT_CONFIGURED" },
        { status: 503 },
      ),
    };
  }
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return {
      response: Response.json(
        { error: "Sign in to send WhatsApp messages.", code: "UNAUTHENTICATED" },
        { status: 401 },
      ),
    };
  }
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) {
    return {
      response: Response.json(
        { error: active.error, code: active.code },
        { status: active.status },
      ),
    };
  }
  return { supabase, user, organization: active.organization };
}

export async function POST(request: Request) {
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const validation = requestSchema.safeParse(input);
  if (!validation.success) {
    return Response.json(
      { error: "Please check the WhatsApp message fields.", details: validation.error.flatten() },
      { status: 400 },
    );
  }
  const body = validation.data;
  if (body.type === "media" && Boolean(body.mediaId) === Boolean(body.link)) {
    return Response.json(
      { error: "Provide exactly one of mediaId or link." },
      { status: 400 },
    );
  }
  if (body.type === "media" && body.link && !body.link.startsWith("https://")) {
    return Response.json({ error: "Media links must use HTTPS." }, { status: 400 });
  }

  const auth = await getAuthenticatedClient();
  if ("response" in auth) return auth.response;
  const organizationId = auth.organization.organizationId;
  const rate = checkRateLimit({
    key: `whatsapp-send:${organizationId}:${auth.user.id}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!rate.allowed) return rateLimitResponse(rate);

  const loaded = await loadOutboundConversationContext(
    auth.supabase,
    organizationId,
    body.conversationId,
  );
  if (!loaded.ok) return loaded.response;
  const { conversation, contact } = loaded.value;

  let templateApproved = false;
  if (body.type === "template") {
    const { data: template, error: templateError } = await auth.supabase
      .from("whatsapp_templates")
      .select("id, approval_status")
      .eq("organization_id", organizationId)
      .eq("whatsapp_account_id", conversation.whatsapp_account_id)
      .eq("template_name", body.templateName)
      .eq("language", body.languageCode)
      .maybeSingle<{ id: string; approval_status: string }>();
    if (templateError) {
      console.error("Failed to verify the WhatsApp template.", templateError);
      return Response.json({ error: "Could not verify the WhatsApp template." }, { status: 500 });
    }
    templateApproved = template?.approval_status === "approved";
    if (!templateApproved) {
      return Response.json(
        { error: "Only an approved, synced WhatsApp template can be sent." },
        { status: 400 },
      );
    }
  }

  const policyResponse = enforceOutboundPolicy({
    kind: body.type === "template" ? "template" : body.type === "media" ? "media" : "text",
    context: loaded.value,
    templateApproved,
  });
  if (policyResponse) return policyResponse;

  const admin = createWhatsAppAdminClient();
  const messageTimestamp = new Date().toISOString();
  const messageType = body.type === "media" ? body.mediaType : body.type;
  const mediaId = body.type === "media" ? body.mediaId ?? null : null;
  const content = body.type === "text"
    ? { text: body.text }
    : body.type === "template"
      ? { template: { name: body.templateName, language: body.languageCode, components: body.components ?? [] } }
      : body.type === "location"
        ? {
          latitude: body.latitude,
          longitude: body.longitude,
          name: body.name ?? null,
          address: body.address ?? null,
        }
        : {
          media: {
            type: body.mediaType,
            source: body.mediaId ? "id" : "link",
            caption: body.caption ?? null,
            filename: body.filename ?? null,
          },
        };
  const preview = body.type === "text"
    ? body.text.slice(0, 300)
    : body.type === "template"
      ? `Template · ${body.templateName}`.slice(0, 300)
      : body.type === "location"
        ? "Location shared"
        : `${body.mediaType} message${body.caption ? `: ${body.caption}` : ""}`.slice(0, 300);

  const { data: queued, error: insertError } = await admin
    .from("whatsapp_messages")
    .insert({
      organization_id: organizationId,
      conversation_id: conversation.id,
      direction: "outbound",
      message_type: messageType,
      content,
      media_id: mediaId,
      media_url: null,
      media_storage_path: null,
      status: "queued",
      message_timestamp: messageTimestamp,
      sender_user_id: auth.user.id,
    })
    .select("id")
    .single<{ id: string }>();
  if (insertError || !queued) {
    console.error("Failed to queue the WhatsApp message.", insertError);
    return Response.json({ error: "Could not queue the WhatsApp message." }, { status: 500 });
  }

  try {
    const service = createWhatsAppService();
    let result: SendMessageResult;
    if (body.type === "text") {
      result = await service.sendTextMessage({
        organizationId,
        accountId: conversation.whatsapp_account_id,
        to: contact.wa_id,
        text: body.text,
        previewUrl: body.previewUrl,
      });
    } else if (body.type === "template") {
      result = await service.sendTemplateMessage({
        organizationId,
        accountId: conversation.whatsapp_account_id,
        to: contact.wa_id,
        templateName: body.templateName,
        languageCode: body.languageCode,
        components: body.components,
      });
    } else if (body.type === "location") {
      result = await service.sendLocationMessage({
        organizationId,
        accountId: conversation.whatsapp_account_id,
        to: contact.wa_id,
        latitude: body.latitude,
        longitude: body.longitude,
        name: body.name,
        address: body.address,
      });
    } else {
      result = await service.sendMediaMessage({
        organizationId,
        accountId: conversation.whatsapp_account_id,
        to: contact.wa_id,
        mediaType: body.mediaType as WhatsAppMediaType,
        mediaId: body.mediaId,
        link: body.link,
        caption: body.caption,
        filename: body.filename,
      });
    }

    const { data: savedMessage, error: updateError } = await admin
      .from("whatsapp_messages")
      .update({
        whatsapp_message_id: result.messageId,
        status: "sent",
        error_details: null,
      })
      .eq("id", queued.id)
      .eq("organization_id", organizationId)
      .select("id, whatsapp_message_id, direction, message_type, content, media_id, media_storage_path, media_mime_type, media_filename, media_size, media_status, media_error, status, message_timestamp, error_details, sender_user_id, created_at")
      .single();
    if (updateError || !savedMessage) {
      console.error("Meta accepted a WhatsApp message but it could not be saved.", updateError);
      return Response.json(
        {
          error: "Meta accepted the message, but the CRM could not save its message ID. Do not resend blindly.",
          code: "MESSAGE_ACCEPTED_NOT_SAVED",
          metaMessageId: result.messageId,
        },
        { status: 500 },
      );
    }

    const { error: conversationUpdateError } = await admin
      .from("whatsapp_conversations")
      .update({
        last_message_at: result.acceptedAt,
        last_message_preview: preview,
        last_message_direction: "outbound",
      })
      .eq("id", conversation.id)
      .eq("organization_id", organizationId);
    if (conversationUpdateError) {
      console.error("Failed to update the WhatsApp conversation preview.", conversationUpdateError);
    }

    emitNewMessage({
      organizationId,
      conversationId: conversation.id,
      message: mapMessage(savedMessage as unknown as MessageRow),
    });
    if (!conversationUpdateError) {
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
        data: mapMessage(savedMessage as unknown as MessageRow),
        providerStatus: result.providerStatus,
        deliveryNote: "Meta accepted the request. Delivery and read statuses are updated by the webhook, not this response.",
      },
      { status: 201 },
    );
  } catch (error) {
    const apiError = error instanceof WhatsAppApiError
      ? error
      : new WhatsAppApiError("Could not send the WhatsApp message.", {
        code: "WHATSAPP_SEND_FAILED",
        cause: error,
      });
    const { error: updateError } = await admin
      .from("whatsapp_messages")
      .update({ status: "failed", error_details: apiError.toSafeJSON() })
      .eq("id", queued.id)
      .eq("organization_id", organizationId);
    if (updateError) {
      console.error("Failed to record a WhatsApp send failure.", updateError);
    }
    return whatsAppErrorResponse(apiError);
  }
}
