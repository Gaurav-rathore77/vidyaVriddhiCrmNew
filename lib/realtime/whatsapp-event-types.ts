export const WHATSAPP_SOCKET_EVENTS = {
  newMessage: "new_message",
  messageStatusUpdated: "message_status_updated",
  conversationUpdated: "conversation_updated",
  unreadCountUpdated: "unread_count_updated",
} as const;

export type WhatsAppSocketEventName =
  (typeof WHATSAPP_SOCKET_EVENTS)[keyof typeof WHATSAPP_SOCKET_EVENTS];

export type RealtimeMessage = {
  id: string;
  whatsappMessageId: string | null;
  direction: "inbound" | "outbound";
  messageType: string;
  content: Record<string, unknown>;
  mediaId: string | null;
  status: string;
  messageTimestamp: string;
  errorDetails: Record<string, unknown> | null;
  senderUserId: string | null;
  createdAt: string;
};

export type NewMessagePayload = {
  organizationId: string;
  conversationId: string;
  message: RealtimeMessage;
};

export type MessageStatusUpdatedPayload = {
  organizationId: string;
  conversationId: string;
  messageId: string;
  whatsappMessageId: string | null;
  status: string;
  errorDetails?: Record<string, unknown> | null;
};

export type ConversationUpdatedPayload = {
  organizationId: string;
  conversationId: string;
  status?: string;
  assignedUserId?: string | null;
  lastMessageAt?: string | null;
  lastMessagePreview?: string | null;
  lastMessageDirection?: "inbound" | "outbound" | null;
  unreadCount?: number;
};

export type UnreadCountUpdatedPayload = {
  organizationId: string;
  conversationId: string;
  unreadCount: number;
};

export function organizationRoom(organizationId: string): string {
  return `org:${organizationId}`;
}

export function conversationRoom(conversationId: string): string {
  return `conversation:${conversationId}`;
}
