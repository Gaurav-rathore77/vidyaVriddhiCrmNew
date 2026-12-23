import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  CONVERSATION_SELECT,
  mapAudit,
  mapConversation,
  mapHistory,
  mapMessage,
  mapNote,
  type AuditRow,
  type ConversationRow,
  type HistoryRow,
  type MessageRow,
  type NoteRow,
} from "@/lib/inbox/server-data";
import { createSignedWhatsAppMediaUrl } from "@/lib/whatsapp/media-storage";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function boundedInt(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/whatsapp/conversations/[id]/messages">,
) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "A valid conversation id is required." }, { status: 400 });
  }
  const organizationId = auth.organization.organizationId;
  const url = new URL(request.url);
  const limit = boundedInt(url.searchParams.get("limit"), 50, 1, 100);

  const { data: conversationData, error: conversationError } = await auth.supabase
    .from("whatsapp_conversations")
    .select(CONVERSATION_SELECT)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (conversationError) {
    console.error("Failed to load the WhatsApp conversation.", conversationError);
    return Response.json({ error: "Could not load the WhatsApp conversation." }, { status: 500 });
  }
  if (!conversationData) {
    return Response.json({ error: "WhatsApp conversation not found." }, { status: 404 });
  }
  const conversation = mapConversation(conversationData as unknown as ConversationRow);

  const cursorParam = url.searchParams.get("cursor");
  let cursor: { messageTimestamp: string; id: string } | null = null;
  if (cursorParam) {
    if (cursorParam.length > 512) {
      return Response.json({ error: "The message cursor is invalid." }, { status: 400 });
    }
    try {
      const parsed = z.object({
        messageTimestamp: z.string().datetime({ offset: true }),
        id: z.string().uuid(),
      }).parse(JSON.parse(Buffer.from(cursorParam, "base64url").toString("utf8")));
      cursor = parsed;
    } catch {
      return Response.json({ error: "The message cursor is invalid." }, { status: 400 });
    }
  }

  let messageQuery = auth.supabase
    .from("whatsapp_messages")
    .select("id, whatsapp_message_id, direction, message_type, content, media_id, media_storage_path, media_mime_type, media_filename, media_size, media_status, media_error, status, message_timestamp, error_details, sender_user_id, created_at")
    .eq("organization_id", organizationId)
    .eq("conversation_id", id)
    .order("message_timestamp", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (cursor) {
    messageQuery = messageQuery.or(
      `message_timestamp.lt.${cursor.messageTimestamp},and(message_timestamp.eq.${cursor.messageTimestamp},id.lt.${cursor.id})`,
    );
  }

  const { data: messageData, error: messageError } = await messageQuery;
  if (messageError) {
    console.error("Failed to load WhatsApp messages.", messageError);
    return Response.json({ error: "Could not load WhatsApp messages." }, { status: 500 });
  }

  const messageRows = (messageData ?? []) as unknown as MessageRow[];
  const hasMore = messageRows.length > limit;
  const page = messageRows.slice(0, limit);
  const oldest = page.at(-1);
  const nextCursor = hasMore && oldest
    ? Buffer.from(JSON.stringify({ messageTimestamp: oldest.message_timestamp, id: oldest.id })).toString("base64url")
    : null;

  const { data: noteData, error: noteError } = await auth.supabase
    .from("whatsapp_internal_notes")
    .select("id, content, user_id, created_at")
    .eq("organization_id", organizationId)
    .eq("conversation_id", id)
    .order("created_at", { ascending: true })
    .limit(100);
  if (noteError) {
    console.error("Failed to load WhatsApp internal notes.", noteError);
  }

  const { data: historyData, error: historyError } = await auth.supabase
    .from("whatsapp_conversations")
    .select("id, last_message_at, last_message_preview, status")
    .eq("organization_id", organizationId)
    .eq("contact_id", conversation.contactId)
    .neq("id", id)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(10);
  if (historyError) {
    console.error("Failed to load WhatsApp conversation history.", historyError);
  }

  const { data: auditData, error: auditError } = await auth.supabase
    .from("whatsapp_conversation_audit")
    .select("id, actor_user_id, action, old_assigned_user_id, new_assigned_user_id, old_status, new_status, created_at")
    .eq("organization_id", organizationId)
    .eq("conversation_id", id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (auditError) {
    console.error("Failed to load WhatsApp conversation audit entries.", auditError);
  }

  const mappedMessages = await Promise.all([...page].reverse().map(async (row) => {
    const mapped = mapMessage(row);
    if (!row.media_storage_path || row.media_status !== "stored") {
      return { ...mapped, mediaSignedUrl: null };
    }
    const mediaSignedUrl = await createSignedWhatsAppMediaUrl(auth.supabase, {
      path: row.media_storage_path,
      download: row.message_type === "document" ? row.media_filename ?? undefined : undefined,
    });
    return { ...mapped, mediaSignedUrl };
  }));

  return Response.json({
    data: {
      conversation,
      messages: mappedMessages,
      notes: ((noteData ?? []) as unknown as NoteRow[]).map(mapNote),
      history: ((historyData ?? []) as unknown as HistoryRow[]).map(mapHistory),
      audit: ((auditData ?? []) as unknown as AuditRow[]).map(mapAudit),
    },
    hasMore,
    nextCursor,
    limit,
  });
}
