export type InboxView = "all" | "unread" | "mine" | "unassigned" | "closed";

export type ConversationStatus = "open" | "pending" | "closed";

export type InboxStatusFilter = "all" | ConversationStatus;

export type AvatarTone =
  | "teal"
  | "sky"
  | "orange"
  | "violet"
  | "rose"
  | "amber"
  | "emerald";

export type MessageDirection = "incoming" | "outgoing";

/**
 * Statuses are intentionally future-ready. Mock outgoing messages only use
 * "not-sent" so the UI never implies that a WhatsApp message was delivered.
 */
export type MessageStatus =
  | "received"
  | "not-sent"
  | "queued"
  | "sent"
  | "delivered"
  | "read"
  | "failed";

export type InboxEmployee = {
  id: string;
  name: string;
  role: string;
  initials: string;
  tone: AvatarTone;
};

export type InboxLead = {
  id: string;
  name: string;
  status: string;
  priority: "Hot" | "Warm" | "Cold";
};

export type InboxAttachment = {
  name: string;
  kind: string;
  size?: string;
};

export type InboxMessage = {
  id: string;
  direction: MessageDirection;
  messageType: string;
  body: string;
  at: string;
  status?: MessageStatus;
  attachment?: InboxAttachment;
  content?: Record<string, unknown>;
  whatsappMessageId?: string | null;
  senderUserId?: string | null;
  errorDetails?: Record<string, unknown> | null;
  mediaSignedUrl?: string | null;
  mediaMimeType?: string | null;
  mediaFilename?: string | null;
  mediaSize?: number | null;
  mediaStatus?: string | null;
  mediaError?: string | null;
};

export type InboxHistoryItem = {
  id: string;
  date: string;
  summary: string;
  outcome: string;
};

export type InboxContact = {
  id: string;
  name: string;
  phone: string;
  waId: string;
  email: string;
  city: string;
  optIn: boolean;
  tone: AvatarTone;
};

export type InboxAuditItem = {
  id: string;
  action: string;
  actorUserId: string | null;
  oldAssignedUserId: string | null;
  newAssignedUserId: string | null;
  oldStatus: string | null;
  newStatus: string | null;
  createdAt: string;
};

export type InboxConversation = {
  id: string;
  accountId: string;
  accountPhoneNumber: string;
  contact: InboxContact;
  assignedTo: string | null;
  status: ConversationStatus;
  unreadCount: number;
  lastMessageAt: string;
  lastMessagePreview: string;
  lastMessageDirection: "inbound" | "outbound" | null;
  serviceWindowExpiresAt: string | null;
  messages: InboxMessage[];
  lead: InboxLead | null;
  leadOptIn: boolean;
  notes: string[];
  history: InboxHistoryItem[];
  audit: InboxAuditItem[];
  tags: string[];
};

export type InboxCounts = Record<InboxView, number>;

export type InboxAccount = {
  id: string;
  businessAccountId: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string | null;
  connectionStatus: string;
  tokenExpiresAt: string | null;
};

export type InboxTemplate = {
  id: string;
  metaTemplateId: string | null;
  templateName: string;
  language: string;
  category: string;
  approvalStatus: string;
  components: unknown;
  qualityScore: string | null;
  rejectedReason: string | null;
  lastSyncedAt: string | null;
};

export type InboxApiMessage = {
  id: string;
  whatsappMessageId: string | null;
  direction: "inbound" | "outbound";
  messageType: string;
  content: Record<string, unknown>;
  mediaId: string | null;
  mediaStoragePath: string | null;
  mediaMimeType: string | null;
  mediaFilename: string | null;
  mediaSize: number | null;
  mediaStatus: string;
  mediaError: string | null;
  mediaSignedUrl?: string | null;
  status: string;
  messageTimestamp: string;
  errorDetails: Record<string, unknown> | null;
  senderUserId: string | null;
  createdAt: string;
};

export type InboxApiNote = {
  id: string;
  content: string;
  userId: string | null;
  createdAt: string;
};

export type InboxApiHistory = {
  id: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  status: string;
};

export type InboxApiAudit = {
  id: string;
  actorUserId: string | null;
  action: string;
  oldAssignedUserId: string | null;
  newAssignedUserId: string | null;
  oldStatus: string | null;
  newStatus: string | null;
  createdAt: string;
};

export type InboxApiConversation = {
  id: string;
  organizationId: string;
  accountId: string;
  accountPhoneNumber: string;
  accountVerifiedName: string | null;
  accountConnectionStatus: string;
  contactId: string;
  contactName: string;
  contactPhone: string;
  contactWaId: string;
  contactProfilePictureUrl: string | null;
  contactOptInStatus: string;
  studentId: string | null;
  leadId: string | null;
  leadName: string | null;
  leadStatus: string | null;
  leadPriority: string | null;
  leadOptIn: boolean;
  assignedUserId: string | null;
  status: ConversationStatus;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastMessageDirection: "inbound" | "outbound" | null;
  unreadCount: number;
  serviceWindowExpiresAt: string | null;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
};
