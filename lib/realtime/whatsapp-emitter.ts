// Server-only emitters. Call these only after the database write succeeds.
import {
  conversationRoom,
  organizationRoom,
  WHATSAPP_SOCKET_EVENTS,
  type ConversationUpdatedPayload,
  type MessageStatusUpdatedPayload,
  type NewMessagePayload,
  type UnreadCountUpdatedPayload,
} from "@/lib/realtime/whatsapp-event-types";
import { getWhatsAppIO } from "@/lib/realtime/whatsapp-io";

export function emitNewMessage(payload: NewMessagePayload): void {
  const io = getWhatsAppIO();
  if (!io) return;
  io.to(conversationRoom(payload.conversationId)).emit(WHATSAPP_SOCKET_EVENTS.newMessage, payload);
}

export function emitMessageStatusUpdated(payload: MessageStatusUpdatedPayload): void {
  const io = getWhatsAppIO();
  if (!io) return;
  io.to(conversationRoom(payload.conversationId)).emit(
    WHATSAPP_SOCKET_EVENTS.messageStatusUpdated,
    payload,
  );
}

export function emitConversationUpdated(payload: ConversationUpdatedPayload): void {
  const io = getWhatsAppIO();
  if (!io) return;
  io.to(organizationRoom(payload.organizationId)).emit(
    WHATSAPP_SOCKET_EVENTS.conversationUpdated,
    payload,
  );
}

export function emitUnreadCountUpdated(payload: UnreadCountUpdatedPayload): void {
  const io = getWhatsAppIO();
  if (!io) return;
  io.to(organizationRoom(payload.organizationId)).emit(
    WHATSAPP_SOCKET_EVENTS.unreadCountUpdated,
    payload,
  );
}
