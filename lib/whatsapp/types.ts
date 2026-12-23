export type WhatsAppMediaType = "image" | "document" | "audio" | "video" | "sticker";

export type WhatsAppTemplateComponent = Record<string, unknown>;

export type SendMessageResult = {
  /** Meta's wamid. This means Meta accepted the request, not that it was delivered. */
  messageId: string;
  waId: string | null;
  messagingProduct: "whatsapp";
  /** Meta's own response status, if present (accepted / held_for_quality_assessment / paused). */
  providerStatus: string | null;
  acceptedAt: string;
};

export type WhatsAppMediaInfo = {
  id: string;
  /** Temporary (about 5 minutes). Backend-only: never return this to the browser. */
  url: string;
  mimeType: string | null;
  sha256: string | null;
  fileSize: number | null;
};

export type WhatsAppDownloadedMedia = {
  bytes: Uint8Array;
  mimeType: string | null;
  sha256: string | null;
  fileSize: number | null;
};

export type WhatsAppAccountDetails = {
  id: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  status: string | null;
  codeVerificationStatus: string | null;
};

export type WhatsAppAccountConnectionStatus =
  | "pending"
  | "connected"
  | "expired"
  | "disconnected"
  | "error";

export type StoredWhatsAppAccount = {
  id: string;
  organizationId: string;
  businessAccountId: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string | null;
  connectionStatus: WhatsAppAccountConnectionStatus;
  tokenExpiresAt: string | null;
  accessTokenCiphertext: string | null;
  accessTokenIv: string | null;
  accessTokenTag: string | null;
  tokenKeyVersion: number;
};

export type WhatsAppAccountContext = Omit<
  StoredWhatsAppAccount,
  "accessTokenCiphertext" | "accessTokenIv" | "accessTokenTag" | "tokenKeyVersion"
> & {
  tokenKeyVersion: number;
};

export type SendTextMessageInput = {
  organizationId: string;
  accountId: string;
  to: string;
  text: string;
  previewUrl?: boolean;
};

export type SendTemplateMessageInput = {
  organizationId: string;
  accountId: string;
  to: string;
  templateName: string;
  languageCode: string;
  components?: WhatsAppTemplateComponent[];
};

export type SendMediaMessageInput = {
  organizationId: string;
  accountId: string;
  to: string;
  mediaType: WhatsAppMediaType;
  mediaId?: string;
  link?: string;
  caption?: string;
  filename?: string;
};

export type GetMediaUrlInput = {
  organizationId: string;
  accountId: string;
  mediaId: string;
};

export type UploadMediaInput = {
  organizationId: string;
  accountId: string;
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
};

export type UploadedWhatsAppMedia = {
  mediaId: string;
  mimeType: string;
  fileName: string;
  size: number;
};

export type MetaMessageTemplate = {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components?: unknown;
  quality_score?: unknown;
  rejected_reason?: string | null;
};

export type ListMessageTemplatesInput = {
  organizationId: string;
  accountId: string;
};

export type SendLocationMessageInput = {
  organizationId: string;
  accountId: string;
  to: string;
  latitude: number;
  longitude: number;
  name?: string;
  address?: string;
};

export type GetAccountDetailsInput = {
  organizationId: string;
  accountId: string;
};

export type ValidateAccountConnectionResult = {
  valid: boolean;
  details: WhatsAppAccountDetails;
};
