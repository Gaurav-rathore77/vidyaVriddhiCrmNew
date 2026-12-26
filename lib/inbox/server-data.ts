export type LeadEmbed = {
  id: string;
  full_name: string;
  status: string;
  priority: string;
  whatsapp_opt_in: boolean;
};

export type ContactEmbed = {
  id: string;
  wa_id: string;
  phone_number: string;
  name: string | null;
  profile_picture_url: string | null;
  lead_id: string | null;
  student_id: string | null;
  opt_in_status: string;
  leads: LeadEmbed | LeadEmbed[] | null;
};

export type AccountEmbed = {
  id: string;
  phone_number_id: string;
  display_phone_number: string;
  verified_name: string | null;
  connection_status: string;
};

export type ConversationRow = {
  id: string;
  organization_id: string;
  whatsapp_account_id: string;
  contact_id: string;
  assigned_user_id: string | null;
  status: "open" | "pending" | "closed";
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_direction: "inbound" | "outbound" | null;
  unread_count: number;
  service_window_expires_at: string | null;
  tags: string[] | null;
  created_at: string;
  updated_at: string;
  whatsapp_contacts: ContactEmbed | ContactEmbed[] | null;
  whatsapp_accounts: AccountEmbed | AccountEmbed[] | null;
};

export type MessageRow = {
  id: string;
  whatsapp_message_id: string | null;
  direction: "inbound" | "outbound";
  message_type: string;
  content: Record<string, unknown> | null;
  media_id: string | null;
  media_storage_path: string | null;
  media_mime_type: string | null;
  media_filename: string | null;
  media_size: number | null;
  media_status: string;
  media_error: string | null;
  status: string;
  message_timestamp: string;
  error_details: Record<string, unknown> | null;
  sender_user_id: string | null;
  created_at: string;
};

export type NoteRow = {
  id: string;
  content: string;
  user_id: string | null;
  created_at: string;
};

export type HistoryRow = {
  id: string;
  last_message_at: string | null;
  last_message_preview: string | null;
  status: string;
};

export type AuditRow = {
  id: string;
  actor_user_id: string | null;
  action: string;
  old_assigned_user_id: string | null;
  new_assigned_user_id: string | null;
  old_status: string | null;
  new_status: string | null;
  created_at: string;
};

export const CONVERSATION_SELECT = `
  id,
  organization_id,
  whatsapp_account_id,
  contact_id,
  assigned_user_id,
  status,
  last_message_at,
  last_message_preview,
  last_message_direction,
  unread_count,
  service_window_expires_at,
  tags,
  created_at,
  updated_at,
  whatsapp_contacts!inner (
    id,
    wa_id,
    phone_number,
    name,
    profile_picture_url,
    lead_id,
    student_id,
    opt_in_status,
    leads ( id, full_name, status, priority, whatsapp_opt_in )
  ),
  whatsapp_accounts!inner (
    id,
    phone_number_id,
    display_phone_number,
    verified_name,
    connection_status
  )
`;

export function firstEmbed<T>(value: T | T[] | null): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value;
}

export function mapConversation(row: ConversationRow) {
  const contact = firstEmbed(row.whatsapp_contacts);
  const account = firstEmbed(row.whatsapp_accounts);
  const lead = firstEmbed(contact?.leads ?? null);
  return {
    id: row.id,
    organizationId: row.organization_id,
    accountId: row.whatsapp_account_id,
    accountPhoneNumber: account?.display_phone_number ?? "",
    accountVerifiedName: account?.verified_name ?? null,
    accountConnectionStatus: account?.connection_status ?? "unknown",
    contactId: row.contact_id,
    contactName: contact?.name || "Unknown contact",
    contactPhone: contact?.phone_number ?? "",
    contactWaId: contact?.wa_id ?? "",
    contactProfilePictureUrl: contact?.profile_picture_url ?? null,
    contactOptInStatus: contact?.opt_in_status ?? "unknown",
    studentId: contact?.student_id ?? null,
    leadId: contact?.lead_id ?? null,
    leadName: lead?.full_name ?? null,
    leadStatus: lead?.status ?? null,
    leadPriority: lead?.priority ?? null,
    leadOptIn: lead?.whatsapp_opt_in === true,
    assignedUserId: row.assigned_user_id,
    status: row.status,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    lastMessageDirection: row.last_message_direction,
    unreadCount: row.unread_count,
    serviceWindowExpiresAt: row.service_window_expires_at,
    tags: row.tags ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapMessage(row: MessageRow) {
  return {
    id: row.id,
    whatsappMessageId: row.whatsapp_message_id,
    direction: row.direction,
    messageType: row.message_type,
    content: row.content ?? {},
    mediaId: row.media_id,
    mediaStoragePath: row.media_storage_path,
    mediaMimeType: row.media_mime_type,
    mediaFilename: row.media_filename,
    mediaSize: row.media_size,
    mediaStatus: row.media_status,
    mediaError: row.media_error,
    status: row.status,
    messageTimestamp: row.message_timestamp,
    errorDetails: row.error_details,
    senderUserId: row.sender_user_id,
    createdAt: row.created_at,
  };
}

export function mapNote(row: NoteRow) {
  return {
    id: row.id,
    content: row.content,
    userId: row.user_id,
    createdAt: row.created_at,
  };
}

export function mapHistory(row: HistoryRow) {
  return {
    id: row.id,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    status: row.status,
  };
}

export function mapAudit(row: AuditRow) {
  return {
    id: row.id,
    actorUserId: row.actor_user_id,
    action: row.action,
    oldAssignedUserId: row.old_assigned_user_id,
    newAssignedUserId: row.new_assigned_user_id,
    oldStatus: row.old_status,
    newStatus: row.new_status,
    createdAt: row.created_at,
  };
}
