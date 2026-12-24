// Server-only Meta webhook verification, normalization and inbox persistence.
import type { SupabaseClient } from "@supabase/supabase-js";
import { hmacSha256Hex, sha256Hex, timingSafeEqualText } from "@/lib/whatsapp/crypto";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { whatsappLogger } from "@/lib/whatsapp/logger";
import { nextServiceWindow } from "@/lib/whatsapp/messaging-policy";
import { extensionForMime, normalizeMimeType, sanitizeFileName, WhatsAppMediaError } from "@/lib/whatsapp/media";
import { uploadWhatsAppMedia, whatsAppMediaPath } from "@/lib/whatsapp/media-storage";
import { createWhatsAppService } from "@/lib/whatsapp/service";
import { runInboundWhatsAppAutomation } from "@/lib/whatsapp/automation-engine";
import { mapMessage, type MessageRow } from "@/lib/inbox/server-data";
import {
  emitConversationUpdated,
  emitMessageStatusUpdated,
  emitNewMessage,
  emitUnreadCountUpdated,
} from "@/lib/realtime/whatsapp-emitter";

type JsonRecord = Record<string, unknown>;

export type WhatsAppWebhookEvent = {
  eventKey: string;
  eventType: string;
  kind: "inbound_message" | "message_status" | "message_error" | "change";
  phoneNumberId: string | null;
  wabaId: string | null;
  payloadHash: string;
  contactProfileName?: string | null;
  message?: JsonRecord;
  status?: JsonRecord;
  error?: JsonRecord;
};

type ResolvedAccount = {
  id: string;
  organization_id: string;
  phone_number_id: string;
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function prune(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== ""),
  );
}

const BLOCKED_WEBHOOK_KEYS = new Set([
  "url",
  "link",
  "identity_key_hash",
  "recipient_identity_key_hash",
  "profile",
]);

/**
 * Keeps only the message fields needed by the inbox/retry pipeline. In
 * particular, temporary media URLs and identity hashes are never persisted.
 */
function sanitizeWebhookValue(value: unknown): unknown {
  if (typeof value === "string") return value.slice(0, 8192);
  if (Array.isArray(value)) return value.slice(0, 50).map(sanitizeWebhookValue);
  if (!isRecord(value)) return value;
  const result: JsonRecord = {};
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED_WEBHOOK_KEYS.has(key)) continue;
    result[key] = sanitizeWebhookValue(item);
  }
  return result;
}

function minimalStatus(status: JsonRecord): JsonRecord {
  return prune({
    id: asString(status.id),
    status: asString(status.status),
    timestamp: asString(status.timestamp),
    recipient_id: asString(status.recipient_id),
    errors: Array.isArray(status.errors) ? sanitizeStatusErrors(status.errors) : undefined,
  });
}

/** Constant-time verification of Meta's X-Hub-Signature-256 header. */
export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
): boolean {
  if (!signatureHeader?.startsWith("sha256=") || !appSecret) return false;
  const provided = signatureHeader.slice("sha256=".length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  return timingSafeEqualText(hmacSha256Hex(appSecret, rawBody), provided);
}

/** Validates the Meta subscription challenge without leaking the verify token. */
export function verifyWebhookChallenge(input: {
  mode: string | null;
  token: string;
  challenge: string;
  verifyToken: string;
}): { ok: true; challenge: string } | { ok: false } {
  if (input.mode !== "subscribe") return { ok: false };
  if (!timingSafeEqualText(input.token, input.verifyToken)) return { ok: false };
  return { ok: true, challenge: input.challenge };
}

/** Normalizes a Meta webhook into per-item, deduplicatable events. */
export function extractWebhookEvents(
  payload: unknown,
  payloadHash: string,
): WhatsAppWebhookEvent[] {
  if (!isRecord(payload) || !Array.isArray(payload.entry)) return [];
  const events: WhatsAppWebhookEvent[] = [];

  for (const entry of payload.entry) {
    if (!isRecord(entry)) continue;
    const wabaId = asString(entry.id);
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const change of changes) {
      if (!isRecord(change)) continue;
      const field = asString(change.field) ?? "unknown";
      const value = isRecord(change.value) ? change.value : {};
      const metadata = isRecord(value.metadata) ? value.metadata : {};
      const phoneNumberId = asString(metadata.phone_number_id);

      if (field === "messages") {
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        const firstContact = contacts.find(isRecord);
        const profile = firstContact && isRecord(firstContact.profile) ? firstContact.profile : null;
        const contactProfileName = profile ? asString(profile.name) : null;

        const messages = Array.isArray(value.messages) ? value.messages : [];
        for (const message of messages) {
          if (!isRecord(message) || !asString(message.id)) continue;
          events.push({
            eventKey: `message:${String(message.id)}`,
            eventType: "inbound_message",
            kind: "inbound_message",
            phoneNumberId,
            wabaId,
            payloadHash,
            contactProfileName,
            message: sanitizeWebhookValue(message) as JsonRecord,
          });
        }

        const statuses = Array.isArray(value.statuses) ? value.statuses : [];
        for (const status of statuses) {
          if (!isRecord(status) || !asString(status.id)) continue;
          events.push({
            eventKey: `status:${String(status.id)}:${String(status.status ?? "unknown")}:${String(status.timestamp ?? "0")}`,
            eventType: "message_status",
            kind: "message_status",
            phoneNumberId,
            wabaId,
            payloadHash,
            status: minimalStatus(status),
          });
        }

        const errors = Array.isArray(value.errors) ? value.errors : [];
        for (const error of errors) {
          if (!isRecord(error)) continue;
          events.push({
            eventKey: `error:${phoneNumberId ?? "unknown"}:${sha256Hex(JSON.stringify(error))}`,
            eventType: "message_error",
            kind: "message_error",
            phoneNumberId,
            wabaId,
            payloadHash,
            error: sanitizeWebhookValue(error) as JsonRecord,
          });
        }

        if (messages.length === 0 && statuses.length === 0 && errors.length === 0) {
          events.push({
            eventKey: `change:messages:${wabaId ?? "unknown"}:${sha256Hex(JSON.stringify(change))}`,
            eventType: field,
            kind: "change",
            phoneNumberId,
            wabaId,
            payloadHash,
          });
        }
        continue;
      }

      events.push({
        eventKey: `change:${field}:${wabaId ?? "unknown"}:${sha256Hex(JSON.stringify(change))}`,
        eventType: field,
        kind: "change",
        phoneNumberId,
        wabaId,
        payloadHash,
      });
    }
  }

  return events;
}

/**
 * Stores a redacted event row and applies its CRM effect. Duplicate event keys
 * are skipped. Raw webhook payloads are never written to the database.
 */
export async function processWhatsAppWebhookEvent(
  admin: SupabaseClient,
  event: WhatsAppWebhookEvent,
): Promise<void> {
  const account = await resolveAccount(admin, event);
  const organizationId = account?.organization_id ?? null;

  const { data: existing, error: existingError } = await admin
    .from("whatsapp_webhook_events")
    .select("id, processing_status")
    .eq("event_key", event.eventKey)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing?.processing_status === "processed" || existing?.processing_status === "processing") {
    return;
  }

  if (existing) {
    const { error } = await admin
      .from("whatsapp_webhook_events")
      .update({
        organization_id: organizationId,
        processing_status: "processing",
        error_summary: null,
        processed_at: null,
      })
      .eq("id", existing.id);
    if (error) throw error;
  } else {
    const { error } = await admin.from("whatsapp_webhook_events").insert({
      organization_id: organizationId,
      event_key: event.eventKey,
      event_type: event.eventType,
      payload_reference: null,
      payload_hash: event.payloadHash,
      processing_status: "processing",
    });
    if (error?.code === "23505") return;
    if (error) throw error;
  }

  try {
    if (!account && event.kind !== "change") {
      await finalizeEvent(admin, event.eventKey, "ignored", "UNKNOWN_WHATSAPP_ACCOUNT");
      return;
    }

    if (event.kind === "message_status") {
      await handleStatus(admin, organizationId, event.status, account?.id);
    } else if (event.kind === "inbound_message") {
      await handleInboundMessage(admin, organizationId, account, event);
    } else if (event.kind === "message_error") {
      whatsappLogger.warn("webhook_message_error", {
        organizationId,
        accountId: account?.id,
        eventKey: event.eventKey,
      });
    }

    await finalizeEvent(admin, event.eventKey, "processed", null);
  } catch (error) {
    const code = isRecord(error) && typeof error.code === "string"
      ? error.code
      : error instanceof Error
        ? "WEBHOOK_PROCESSING_FAILED"
        : "WEBHOOK_PROCESSING_FAILED";
    await finalizeEvent(admin, event.eventKey, "failed", code);
    throw error;
  }
}

async function resolveAccount(
  admin: SupabaseClient,
  event: WhatsAppWebhookEvent,
): Promise<ResolvedAccount | null> {
  if (event.phoneNumberId) {
    const { data, error } = await admin
      .from("whatsapp_accounts")
      .select("id, organization_id, phone_number_id")
      .eq("phone_number_id", event.phoneNumberId)
      .neq("connection_status", "disconnected")
      .maybeSingle<ResolvedAccount>();
    if (error) throw error;
    if (data) return data;
  }
  if (event.wabaId) {
    const { data, error } = await admin
      .from("whatsapp_accounts")
      .select("id, organization_id, phone_number_id")
      .eq("business_account_id", event.wabaId)
      .neq("connection_status", "disconnected")
      .limit(1)
      .maybeSingle<ResolvedAccount>();
    if (error) throw error;
    return data ?? null;
  }
  return null;
}

async function finalizeEvent(
  admin: SupabaseClient,
  eventKey: string,
  status: "processed" | "failed" | "ignored",
  errorSummary: string | null,
): Promise<void> {
  const { error } = await admin
    .from("whatsapp_webhook_events")
    .update({
      processing_status: status,
      error_summary: errorSummary,
      processed_at: new Date().toISOString(),
    })
    .eq("event_key", eventKey);
  if (error) throw error;
}

const STATUS_RANK: Record<string, number> = {
  queued: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

function mapStatus(value: string | null): string | null {
  if (value === "sent" || value === "delivered" || value === "read" || value === "failed") {
    return value;
  }
  return null;
}

export function shouldAdvanceWhatsAppStatus(current: string, next: string): boolean {
  if (current === "failed") return false;
  if (next === "failed") return true;
  return (STATUS_RANK[next] ?? -1) > (STATUS_RANK[current] ?? -1);
}

function sanitizeStatusErrors(errors: unknown): JsonRecord[] {
  if (!Array.isArray(errors)) return [];
  return errors.filter(isRecord).slice(0, 3).map((error) => prune({
    code: typeof error.code === "number" ? error.code : undefined,
    title: typeof error.title === "string" ? error.title.slice(0, 200) : undefined,
    message: typeof error.message === "string" ? error.message.slice(0, 500) : undefined,
    details: isRecord(error.error_data) && typeof error.error_data.details === "string"
      ? error.error_data.details.slice(0, 500)
      : undefined,
  }));
}

async function handleStatus(
  admin: SupabaseClient,
  organizationId: string | null,
  status: JsonRecord | undefined,
  accountId?: string | null,
): Promise<void> {
  if (!organizationId || !status) return;
  const wamid = asString(status.id);
  const nextStatus = mapStatus(asString(status.status));
  if (!wamid || !nextStatus) return;

  const errors = sanitizeStatusErrors(status.errors);
  if (accountId && errors.some((error) => error.code === 190)) {
    const { error: accountError } = await admin
      .from("whatsapp_accounts")
      .update({ connection_status: "expired" })
      .eq("id", accountId)
      .eq("organization_id", organizationId);
    if (accountError) {
      whatsappLogger.warn("whatsapp_account_expiry_update_failed", {
        organizationId,
        accountId,
        code: accountError.code,
      });
    }
  }

  const { data: message, error } = await admin
    .from("whatsapp_messages")
    .select("id, status, conversation_id, whatsapp_message_id")
    .eq("organization_id", organizationId)
    .eq("whatsapp_message_id", wamid)
    .maybeSingle<{
      id: string;
      status: string;
      conversation_id: string;
      whatsapp_message_id: string | null;
    }>();
  if (error) throw error;
  if (!message) {
    whatsappLogger.warn("webhook_status_for_unknown_message", { organizationId });
    return;
  }
  if (!shouldAdvanceWhatsAppStatus(message.status, nextStatus)) return;

  const errorDetails = nextStatus === "failed" && errors.length > 0 ? { errors } : null;
  const { error: updateError } = await admin
    .from("whatsapp_messages")
    .update({
      status: nextStatus,
      ...(errorDetails ? { error_details: errorDetails } : {}),
    })
    .eq("id", message.id)
    .eq("organization_id", organizationId);
  if (updateError) throw updateError;

  emitMessageStatusUpdated({
    organizationId,
    conversationId: message.conversation_id,
    messageId: message.id,
    whatsappMessageId: message.whatsapp_message_id,
    status: nextStatus,
    errorDetails,
  });
}

function mapMessageType(type: string): string {
  const supported = new Set([
    "text", "image", "document", "audio", "video", "template",
    "interactive", "location", "contact", "sticker",
  ]);
  if (supported.has(type)) return type;
  if (type === "contacts") return "contact";
  if (type === "button") return "interactive";
  return "unknown";
}

function extractMediaId(message: JsonRecord, type: string): string | null {
  const media = isRecord(message[type]) ? message[type] : null;
  return media ? asString(media.id) : null;
}

function extractMessageContent(message: JsonRecord, type: string): JsonRecord {
  const media = isRecord(message[type]) ? message[type] : {};
  switch (type) {
    case "text": {
      const text = isRecord(message.text) ? message.text : {};
      return { text: (asString(text.body) ?? "").slice(0, 4096) };
    }
    case "image":
    case "video":
    case "document":
      return prune({
        caption: asString(media.caption)?.slice(0, 1024),
        filename: asString(media.filename)?.slice(0, 255),
        mimeType: asString(media.mime_type),
      });
    case "audio":
    case "sticker":
      return prune({
        mimeType: asString(media.mime_type),
        animated: typeof media.animated === "boolean" ? media.animated : undefined,
        voice: typeof media.voice === "boolean" ? media.voice : undefined,
      });
    case "location": {
      const location = isRecord(message.location) ? message.location : {};
      return prune({
        latitude: typeof location.latitude === "number" ? location.latitude : undefined,
        longitude: typeof location.longitude === "number" ? location.longitude : undefined,
        name: asString(location.name)?.slice(0, 200),
        address: asString(location.address)?.slice(0, 300),
      });
    }
    case "contacts":
      return { count: Array.isArray(message.contacts) ? message.contacts.length : 0 };
    case "reaction": {
      const reaction = isRecord(message.reaction) ? message.reaction : {};
      return prune({
        emoji: asString(reaction.emoji),
        messageId: asString(reaction.message_id),
      });
    }
    case "interactive": {
      const interactive = isRecord(message.interactive) ? message.interactive : {};
      const reply = isRecord(interactive.button_reply)
        ? interactive.button_reply
        : isRecord(interactive.list_reply)
          ? interactive.list_reply
          : {};
      return prune({
        type: asString(interactive.type),
        replyId: asString(reply.id),
        replyTitle: asString(reply.title)?.slice(0, 200),
      });
    }
    case "button": {
      const button = isRecord(message.button) ? message.button : {};
      return prune({
        text: asString(button.text)?.slice(0, 200),
        payload: asString(button.payload)?.slice(0, 500),
      });
    }
    case "template": {
      const template = isRecord(message.template) ? message.template : {};
      const language = isRecord(template.language) ? template.language : {};
      return prune({
        name: asString(template.name),
        language: asString(language.code),
      });
    }
    default:
      return {};
  }
}

function messagePreview(type: string, content: JsonRecord): string {
  const text = typeof content.text === "string" ? content.text.trim() : "";
  if (type === "text") return (text || "New message").slice(0, 300);
  if (type === "template") return `Template · ${String(content.name ?? "message")}`.slice(0, 300);
  if (["image", "document", "audio", "video", "sticker"].includes(type)) {
    const caption = typeof content.caption === "string" ? content.caption.trim() : "";
    return (caption || `New ${type} message`).slice(0, 300);
  }
  if (type === "location") return "Location shared";
  if (type === "contact") return "Contact shared";
  if (type === "interactive") return String(content.replyTitle ?? "Interactive reply").slice(0, 300);
  return "New WhatsApp message";
}

function messageTimestamp(message: JsonRecord): string {
  const seconds = Number(message.timestamp);
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000).toISOString()
    : new Date().toISOString();
}

async function findOrCreateContact(
  admin: SupabaseClient,
  input: { organizationId: string; accountId: string; waId: string; name: string | null },
): Promise<string> {
  const { data: existing, error } = await admin
    .from("whatsapp_contacts")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("whatsapp_account_id", input.accountId)
    .eq("wa_id", input.waId)
    .maybeSingle<{ id: string }>();
  if (error) throw error;
  if (existing) {
    if (input.name) {
      await admin.from("whatsapp_contacts").update({ name: input.name }).eq("id", existing.id);
    }
    return existing.id;
  }

  const { data: created, error: insertError } = await admin
    .from("whatsapp_contacts")
    .insert({
      organization_id: input.organizationId,
      whatsapp_account_id: input.accountId,
      phone_number: `+${input.waId}`,
      name: input.name,
    })
    .select("id")
    .single<{ id: string }>();
  if (!insertError) return created.id;
  if (insertError.code === "23505") {
    const { data: raced, error: raceError } = await admin
      .from("whatsapp_contacts")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("whatsapp_account_id", input.accountId)
      .eq("wa_id", input.waId)
      .maybeSingle<{ id: string }>();
    if (raceError) throw raceError;
    if (raced) return raced.id;
  }
  throw insertError;
}

async function findOrCreateConversation(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    accountId: string;
    contactId: string;
    messageAt: string;
    preview: string;
  },
): Promise<{ id: string; unreadCount: number; serviceWindowExpiresAt: string | null; created: boolean }> {
  const { data: existing, error } = await admin
    .from("whatsapp_conversations")
    .select("id, unread_count, service_window_expires_at")
    .eq("organization_id", input.organizationId)
    .eq("whatsapp_account_id", input.accountId)
    .eq("contact_id", input.contactId)
    .neq("status", "closed")
    .maybeSingle<{ id: string; unread_count: number; service_window_expires_at: string | null }>();
  if (error) throw error;
  if (existing) {
    return {
      id: existing.id,
      unreadCount: existing.unread_count,
      serviceWindowExpiresAt: existing.service_window_expires_at,
      created: false,
    };
  }

  const window = nextServiceWindow(null, input.messageAt);
  const { data: created, error: insertError } = await admin
    .from("whatsapp_conversations")
    .insert({
      organization_id: input.organizationId,
      whatsapp_account_id: input.accountId,
      contact_id: input.contactId,
      status: "open",
      last_message_at: input.messageAt,
      last_message_preview: input.preview,
      last_message_direction: "inbound",
      last_inbound_at: window.lastInboundAt,
      service_window_expires_at: window.serviceWindowExpiresAt,
      unread_count: 0,
    })
    .select("id, unread_count, service_window_expires_at")
    .single<{ id: string; unread_count: number; service_window_expires_at: string | null }>();
  if (!insertError) {
    return {
      id: created.id,
      unreadCount: created.unread_count,
      serviceWindowExpiresAt: created.service_window_expires_at,
      created: true,
    };
  }
  if (insertError.code === "23505") {
    const { data: raced, error: raceError } = await admin
      .from("whatsapp_conversations")
      .select("id, unread_count, service_window_expires_at")
      .eq("organization_id", input.organizationId)
      .eq("whatsapp_account_id", input.accountId)
      .eq("contact_id", input.contactId)
      .neq("status", "closed")
      .maybeSingle<{ id: string; unread_count: number; service_window_expires_at: string | null }>();
    if (raceError) throw raceError;
    if (raced) {
      return {
        id: raced.id,
        unreadCount: raced.unread_count,
        serviceWindowExpiresAt: raced.service_window_expires_at,
        created: false,
      };
    }
  }
  throw insertError;
}

async function handleInboundMessage(
  admin: SupabaseClient,
  organizationId: string | null,
  account: ResolvedAccount | null,
  event: WhatsAppWebhookEvent,
): Promise<void> {
  if (!organizationId || !account || !event.message) return;
  const message = event.message;
  const waIdRaw = asString(message.from);
  const waId = waIdRaw?.replace(/\D/g, "") ?? "";
  const providerId = asString(message.id);
  if (!providerId || !/^[1-9]\d{6,14}$/.test(waId)) {
    whatsappLogger.warn("webhook_inbound_message_invalid", {
      organizationId,
      accountId: account.id,
    });
    return;
  }

  const messageAt = messageTimestamp(message);
  const contactId = await findOrCreateContact(admin, {
    organizationId,
    accountId: account.id,
    waId,
    name: event.contactProfileName ?? null,
  });

  const type = asString(message.type) ?? "unknown";
  const content = extractMessageContent(message, type);
  const preview = messagePreview(type, content);
  const mediaId = extractMediaId(message, type);
  const conversation = await findOrCreateConversation(admin, {
    organizationId,
    accountId: account.id,
    contactId,
    messageAt,
    preview,
  });

  const { data: insertedMessage, error: insertError } = await admin
    .from("whatsapp_messages")
    .insert({
      organization_id: organizationId,
      conversation_id: conversation.id,
      whatsapp_message_id: providerId,
      direction: "inbound",
      message_type: mapMessageType(type),
      content,
      media_id: mediaId,
      media_url: null,
      media_storage_path: null,
      media_status: mediaId ? "pending" : "none",
      status: "received",
      message_timestamp: messageAt,
      error_details: null,
    })
    .select("id, whatsapp_message_id, direction, message_type, content, media_id, media_storage_path, media_mime_type, media_filename, media_size, media_status, media_error, status, message_timestamp, error_details, sender_user_id, created_at")
    .single<MessageRow>();
  if (insertError) {
    if (insertError.code === "23505") return;
    throw insertError;
  }
  if (!insertedMessage) throw new Error("Inbound WhatsApp message was not returned after insert");

  const nextUnreadCount = conversation.unreadCount + 1;
  const window = nextServiceWindow(conversation.serviceWindowExpiresAt, messageAt);
  const { error: conversationError } = await admin
    .from("whatsapp_conversations")
    .update({
      last_message_at: messageAt,
      last_inbound_at: window.lastInboundAt,
      service_window_expires_at: window.serviceWindowExpiresAt,
      last_message_preview: preview,
      last_message_direction: "inbound",
      unread_count: nextUnreadCount,
    })
    .eq("id", conversation.id)
    .eq("organization_id", organizationId);
  if (conversationError) throw conversationError;

  if (mediaId) {
    await ingestInboundMedia(admin, {
      organizationId,
      accountId: account.id,
      conversationId: conversation.id,
      messageId: insertedMessage.id,
      mediaId,
      mimeType: typeof content.mimeType === "string" ? content.mimeType : null,
      fileName: typeof content.filename === "string" ? content.filename : null,
    });
  }

  emitNewMessage({
    organizationId,
    conversationId: conversation.id,
    message: mapMessage(insertedMessage),
  });
  emitConversationUpdated({
    organizationId,
    conversationId: conversation.id,
    lastMessageAt: messageAt,
    lastMessagePreview: preview,
    lastMessageDirection: "inbound",
    unreadCount: nextUnreadCount,
  });
  emitUnreadCountUpdated({
    organizationId,
    conversationId: conversation.id,
    unreadCount: nextUnreadCount,
  });

  try {
    await runInboundWhatsAppAutomation({
      admin,
      organizationId,
      accountId: account.id,
      conversationId: conversation.id,
      contactId,
      messageId: insertedMessage.id,
      messageAt,
      messageText: typeof content.text === "string" ? content.text : null,
      conversationCreated: conversation.created,
    });
  } catch (error) {
    whatsappLogger.warn("whatsapp_automation_run_failed", {
      organizationId,
      conversationId: conversation.id,
      code: error instanceof WhatsAppApiError
        ? error.code
        : isRecord(error) && typeof error.code === "string"
          ? error.code
          : "AUTOMATION_FAILED",
    });
  }
}

async function ingestInboundMedia(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    accountId: string;
    conversationId: string;
    messageId: string;
    mediaId: string;
    mimeType: string | null;
    fileName: string | null;
  },
): Promise<void> {
  try {
    const service = createWhatsAppService();
    const media = await service.downloadMedia({
      organizationId: input.organizationId,
      accountId: input.accountId,
      mediaId: input.mediaId,
    });
    const mimeType = normalizeMimeType(media.mimeType ?? input.mimeType ?? "application/octet-stream");
    const fileName = sanitizeFileName(
      input.fileName ?? `whatsapp-${input.messageId}.${extensionForMime(mimeType)}`,
      extensionForMime(mimeType),
    );
    const path = whatsAppMediaPath({
      organizationId: input.organizationId,
      direction: "incoming",
      conversationId: input.conversationId,
      messageId: input.messageId,
      fileName,
    });
    await uploadWhatsAppMedia(admin, { path, bytes: media.bytes, mimeType });
    await admin
      .from("whatsapp_messages")
      .update({
        media_storage_path: path,
        media_mime_type: mimeType,
        media_filename: fileName,
        media_size: media.bytes.byteLength,
        media_status: "stored",
        media_error: null,
      })
      .eq("id", input.messageId)
      .eq("organization_id", input.organizationId);
  } catch (error) {
    const code = error instanceof WhatsAppMediaError
      ? error.code
      : error instanceof WhatsAppApiError
        ? error.code
        : "MEDIA_INGESTION_FAILED";
    await admin
      .from("whatsapp_messages")
      .update({ media_status: "failed", media_error: code })
      .eq("id", input.messageId)
      .eq("organization_id", input.organizationId);
    whatsappLogger.warn("inbound_media_ingestion_failed", {
      organizationId: input.organizationId,
      accountId: input.accountId,
      messageId: input.messageId,
      code,
    });
  }
}

// ============================================================================
// Durable webhook pipeline used by /api/webhooks/whatsapp
// ============================================================================

export type WhatsAppWebhookPersistResult = {
  accepted: number;
  ignored: number;
  duplicates: number;
};

export type WhatsAppWebhookProcessOutcome = "processed" | "ignored" | "skipped";

type PersistedWebhookRow = {
  id: string;
  organization_id: string | null;
  processing_status: string;
  event_payload: WhatsAppWebhookEvent | null;
  attempt_count: number;
  last_attempt_at: string | null;
};

function safeErrorCode(error: unknown): string {
  if (isRecord(error) && typeof error.code === "string") return error.code.slice(0, 64);
  return "WEBHOOK_PROCESSING_FAILED";
}

async function cachedResolveAccount(
  admin: SupabaseClient,
  event: WhatsAppWebhookEvent,
  cache: Map<string, ResolvedAccount | null>,
): Promise<ResolvedAccount | null> {
  const key = event.phoneNumberId
    ? `phone:${event.phoneNumberId}`
    : event.wabaId
      ? `waba:${event.wabaId}`
      : null;
  if (!key) return null;
  if (!cache.has(key)) cache.set(key, await resolveAccount(admin, event));
  return cache.get(key) ?? null;
}

/**
 * Persists normalized events before the HTTP response. Only the minimal event
 * needed for retry is stored; the raw Meta payload is never written.
 */
export async function persistWhatsAppWebhookEvents(
  admin: SupabaseClient,
  events: WhatsAppWebhookEvent[],
): Promise<WhatsAppWebhookPersistResult> {
  const accountCache = new Map<string, ResolvedAccount | null>();
  let accepted = 0;
  let ignored = 0;
  let duplicates = 0;

  for (const event of events) {
    const account = await cachedResolveAccount(admin, event, accountCache);
    const organizationId = account?.organization_id ?? null;
    const processable = Boolean(account) || event.kind === "change";
    const now = new Date().toISOString();

    const { error } = await admin.from("whatsapp_webhook_events").insert({
      organization_id: organizationId,
      event_key: event.eventKey,
      event_type: event.eventType,
      payload_reference: null,
      payload_hash: event.payloadHash,
      event_payload: event,
      processing_status: processable ? "received" : "ignored",
      error_summary: processable ? null : "UNKNOWN_WHATSAPP_ACCOUNT",
      processed_at: processable ? null : now,
    });

    if (!error) {
      if (processable) accepted += 1;
      else ignored += 1;
      continue;
    }
    if (error.code !== "23505") throw error;

    duplicates += 1;
    // A Meta retry can recover a previously failed/stuck event. Never touch a
    // processed event, and never overwrite an already resolved tenant with null.
    const update: Record<string, unknown> = { event_payload: event };
    if (organizationId) update.organization_id = organizationId;
    const { error: updateError } = await admin
      .from("whatsapp_webhook_events")
      .update(update)
      .eq("event_key", event.eventKey)
      .in("processing_status", ["received", "failed"]);
    if (updateError) throw updateError;
  }

  return { accepted, ignored, duplicates };
}

/** Claims and processes one already-persisted event. Safe to call twice. */
export async function processPersistedWhatsAppWebhookEvent(
  admin: SupabaseClient,
  eventKey: string,
): Promise<WhatsAppWebhookProcessOutcome> {
  const { data: row, error } = await admin
    .from("whatsapp_webhook_events")
    .select("id, organization_id, processing_status, event_payload, attempt_count, last_attempt_at")
    .eq("event_key", eventKey)
    .maybeSingle<PersistedWebhookRow>();
  if (error) throw error;
  if (!row || row.processing_status === "processed" || row.processing_status === "ignored") {
    return "skipped";
  }

  const now = new Date().toISOString();
  const staleBefore = new Date(Date.now() - 15 * 60_000).toISOString();
  const claim = {
    processing_status: "processing",
    attempt_count: (row.attempt_count ?? 0) + 1,
    last_attempt_at: now,
    error_summary: null,
    processed_at: null,
  };

  let claimed: { id: string }[] = [];
  if (row.processing_status === "received" || row.processing_status === "failed") {
    const { data, error: claimError } = await admin
      .from("whatsapp_webhook_events")
      .update(claim)
      .eq("id", row.id)
      .in("processing_status", ["received", "failed"])
      .select("id");
    if (claimError) throw claimError;
    claimed = data ?? [];
  } else if (
    row.processing_status === "processing"
    && row.last_attempt_at
    && row.last_attempt_at < staleBefore
  ) {
    const { data, error: claimError } = await admin
      .from("whatsapp_webhook_events")
      .update(claim)
      .eq("id", row.id)
      .eq("processing_status", "processing")
      .lt("last_attempt_at", staleBefore)
      .select("id");
    if (claimError) throw claimError;
    claimed = data ?? [];
  }
  if (claimed.length === 0) return "skipped";

  try {
    if (!row.event_payload) throw new Error("MISSING_EVENT_PAYLOAD");
    const outcome = await applyPersistedWebhookEvent(admin, row.event_payload);
    const { error: finalizeError } = await admin
      .from("whatsapp_webhook_events")
      .update({
        processing_status: outcome === "ignored" ? "ignored" : "processed",
        error_summary: outcome === "ignored" ? "UNKNOWN_WHATSAPP_ACCOUNT" : null,
        processed_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    if (finalizeError) throw finalizeError;
    return outcome;
  } catch (error) {
    await admin
      .from("whatsapp_webhook_events")
      .update({
        processing_status: "failed",
        error_summary: safeErrorCode(error),
        processed_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    throw error;
  }
}

async function applyPersistedWebhookEvent(
  admin: SupabaseClient,
  event: WhatsAppWebhookEvent,
): Promise<"processed" | "ignored"> {
  const account = await resolveAccount(admin, event);
  const organizationId = account?.organization_id ?? null;
  if (!account && event.kind !== "change") return "ignored";

  if (event.kind === "message_status") {
    await handleStatus(admin, organizationId, event.status, account?.id);
  } else if (event.kind === "inbound_message") {
    await handleInboundMessage(admin, organizationId, account, event);
  } else if (event.kind === "message_error") {
    whatsappLogger.warn("webhook_message_error", {
      organizationId,
      accountId: account?.id,
      eventKey: event.eventKey,
    });
  }
  return "processed";
}

/**
 * Admin-triggered recovery for failed or stale events in one tenant.
 * The caller must authenticate and authorize the organization first.
 */
export async function retryFailedWhatsAppWebhookEvents(
  admin: SupabaseClient,
  input: { organizationId: string; limit?: number },
): Promise<{ retried: number; processed: number; failed: number; skipped: number }> {
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);
  const staleBefore = new Date(Date.now() - 15 * 60_000).toISOString();

  const { error: staleError } = await admin
    .from("whatsapp_webhook_events")
    .update({
      processing_status: "failed",
      error_summary: "STALE_PROCESSING",
      processed_at: new Date().toISOString(),
    })
    .eq("organization_id", input.organizationId)
    .eq("processing_status", "processing")
    .lt("last_attempt_at", staleBefore);
  if (staleError) throw staleError;

  const { data, error } = await admin
    .from("whatsapp_webhook_events")
    .select("event_key")
    .eq("organization_id", input.organizationId)
    .eq("processing_status", "failed")
    .order("received_at", { ascending: true })
    .limit(limit);
  if (error) throw error;

  let processed = 0;
  let failed = 0;
  let skipped = 0;
  for (const item of data ?? []) {
    try {
      const outcome = await processPersistedWhatsAppWebhookEvent(admin, item.event_key);
      if (outcome === "processed") processed += 1;
      else skipped += 1;
    } catch {
      failed += 1;
    }
  }
  return { retried: data?.length ?? 0, processed, failed, skipped };
}
