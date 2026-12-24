// Server-only WhatsApp Cloud API service. Never import from a client component.
import {
  SupabaseWhatsAppAccountStore,
  type WhatsAppAccountRepository,
} from "@/lib/whatsapp/account-store";
import { getWhatsAppConfig, type WhatsAppConfig } from "@/lib/whatsapp/config";
import { decryptAccessToken } from "@/lib/whatsapp/crypto";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { GraphApiClient } from "@/lib/whatsapp/graph-client";
import { whatsappLogger, type WhatsAppLogger } from "@/lib/whatsapp/logger";
import type {
  GetAccountDetailsInput,
  GetMediaUrlInput,
  ListMessageTemplatesInput,
  MetaMessageTemplate,
  SendLocationMessageInput,
  SendMediaMessageInput,
  SendMessageResult,
  SendTemplateMessageInput,
  SendTextMessageInput,
  StoredWhatsAppAccount,
  UploadMediaInput,
  UploadedWhatsAppMedia,
  ValidateAccountConnectionResult,
  WhatsAppAccountContext,
  WhatsAppAccountDetails,
  WhatsAppDownloadedMedia,
  WhatsAppMediaInfo,
  WhatsAppMediaType,
  WhatsAppTemplateComponent,
} from "@/lib/whatsapp/types";

type MetaSendResponse = {
  messaging_product?: string;
  contacts?: { input?: string; wa_id?: string }[];
  messages?: { id?: string; message_status?: string }[];
};

type MetaMediaResponse = {
  id?: string;
  url?: string;
  mime_type?: string;
  sha256?: string;
  file_size?: number | string;
};

type MetaPhoneNumberResponse = {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  status?: string;
  code_verification_status?: string;
};

export type WhatsAppServiceDependencies = {
  accountStore?: WhatsAppAccountRepository;
  config?: WhatsAppConfig;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: WhatsAppLogger;
  now?: () => Date;
};

function normalizeWaId(value: string): string {
  const digits = value.replace(/\D/g, "").replace(/^00/, "");
  if (!/^[1-9]\d{6,14}$/.test(digits)) {
    throw new WhatsAppApiError(
      "Recipient phone number must include the country code (for example +919876543210).",
      { code: "INVALID_RECIPIENT" },
    );
  }
  return digits;
}

/**
 * Meta prepends the business number's country code when the recipient has no
 * leading "+". Always send an explicit E.164-style value.
 */
function normalizeRecipient(value: string): string {
  return `+${normalizeWaId(value)}`;
}

function assertText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new WhatsAppApiError("WhatsApp text message cannot be empty.", {
      code: "EMPTY_MESSAGE",
    });
  }
  if (text.length > 4096) {
    throw new WhatsAppApiError("WhatsApp text messages are limited to 4096 characters.", {
      code: "MESSAGE_TOO_LONG",
    });
  }
  return text;
}

function parseFileSize(value: number | string | undefined): number | null {
  if (value === undefined || value === null || value === "") return null;
  const size = Number(value);
  return Number.isFinite(size) && size >= 0 ? size : null;
}

function parseSendResponse(response: MetaSendResponse, now: Date): SendMessageResult {
  const message = response.messages?.[0];
  if (!message?.id) {
    throw new WhatsAppApiError(
      "Meta accepted the HTTP request but returned no WhatsApp message ID.",
      { code: "MISSING_MESSAGE_ID" },
    );
  }
  return {
    messageId: message.id,
    waId: response.contacts?.[0]?.wa_id ?? null,
    messagingProduct: "whatsapp",
    providerStatus: message.message_status ?? null,
    acceptedAt: now.toISOString(),
  };
}

function toAccountContext(account: StoredWhatsAppAccount): WhatsAppAccountContext {
  return {
    id: account.id,
    organizationId: account.organizationId,
    businessAccountId: account.businessAccountId,
    phoneNumberId: account.phoneNumberId,
    displayPhoneNumber: account.displayPhoneNumber,
    verifiedName: account.verifiedName,
    connectionStatus: account.connectionStatus,
    tokenExpiresAt: account.tokenExpiresAt,
    tokenKeyVersion: account.tokenKeyVersion,
  };
}

export class WhatsAppService {
  private accountStoreInstance?: WhatsAppAccountRepository;

  constructor(private readonly dependencies: WhatsAppServiceDependencies = {}) {}

  private getConfig(): WhatsAppConfig {
    return this.dependencies.config ?? getWhatsAppConfig();
  }

  private getAccountStore(): WhatsAppAccountRepository {
    if (this.dependencies.accountStore) return this.dependencies.accountStore;
    this.accountStoreInstance ??= new SupabaseWhatsAppAccountStore();
    return this.accountStoreInstance;
  }

  private now(): Date {
    return this.dependencies.now?.() ?? new Date();
  }

  private async withAccount<T>(
    input: { organizationId: string; accountId: string },
    callback: (account: WhatsAppAccountContext, client: GraphApiClient) => Promise<T>,
  ): Promise<T> {
    const config = this.getConfig();
    const store = this.getAccountStore();
    const stored = await store.findById(input.organizationId, input.accountId);
    if (!stored) {
      throw new WhatsAppApiError("WhatsApp account not found for this workspace.", {
        code: "ACCOUNT_NOT_FOUND",
        httpStatus: 404,
      });
    }

    if (stored.connectionStatus === "disconnected") {
      throw new WhatsAppApiError(
        "This WhatsApp account is disconnected. Reconnect it before sending.",
        { code: "ACCOUNT_DISCONNECTED", httpStatus: 409 },
      );
    }

    if (stored.tokenExpiresAt && Date.parse(stored.tokenExpiresAt) <= this.now().getTime()) {
      await store.updateConnectionStatus(input.organizationId, input.accountId, "expired").catch(
        (error: unknown) => {
          whatsappLogger.error("account_status_update_failed", {
            organizationId: input.organizationId,
            accountId: input.accountId,
            reason: error instanceof Error ? error.message : "unknown",
          });
        },
      );
      throw new WhatsAppApiError(
        "The WhatsApp access token has expired. Reconnect this phone number.",
        { code: "TOKEN_EXPIRED", httpStatus: 401 },
      );
    }

    if (
      !stored.accessTokenCiphertext
      || !stored.accessTokenIv
      || !stored.accessTokenTag
    ) {
      throw new WhatsAppApiError(
        "This WhatsApp account has no stored access token. Complete the connection flow first.",
        { code: "ACCOUNT_TOKEN_MISSING", httpStatus: 409 },
      );
    }

    let accessToken: string;
    try {
      accessToken = decryptAccessToken(
        {
          ciphertext: stored.accessTokenCiphertext,
          iv: stored.accessTokenIv,
          tag: stored.accessTokenTag,
        },
        config.credentialEncryptionKey,
      );
    } catch (error) {
      await store.updateConnectionStatus(input.organizationId, input.accountId, "error").catch(
        () => undefined,
      );
      throw error;
    }

    const client = new GraphApiClient({
      accessToken,
      apiVersion: config.graphApiVersion,
      baseUrl: config.graphApiBaseUrl,
      timeoutMs: config.requestTimeoutMs,
      maxRetries: config.maxRetries,
      fetchImpl: this.dependencies.fetchImpl,
      sleepImpl: this.dependencies.sleepImpl,
      logger: this.dependencies.logger,
      context: {
        organizationId: input.organizationId,
        accountId: input.accountId,
        phoneNumberId: stored.phoneNumberId,
      },
    });

    try {
      return await callback(toAccountContext(stored), client);
    } catch (error) {
      if (
        error instanceof WhatsAppApiError
        && (error.metaCode === 190 || error.httpStatus === 401)
      ) {
        await store.updateConnectionStatus(input.organizationId, input.accountId, "expired").catch(
          () => undefined,
        );
      }
      throw error;
    }
  }

  async sendTextMessage(input: SendTextMessageInput): Promise<SendMessageResult> {
    const to = normalizeRecipient(input.to);
    const text = assertText(input.text);
    return this.withAccount(input, async (account, client) => {
      const response = await client.postJson<MetaSendResponse>(
        `${account.phoneNumberId}/messages`,
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "text",
          text: { preview_url: input.previewUrl ?? false, body: text },
        },
        "send_text_message",
      );
      return parseSendResponse(response, this.now());
    });
  }

  async sendTemplateMessage(input: SendTemplateMessageInput): Promise<SendMessageResult> {
    const to = normalizeRecipient(input.to);
    if (!input.templateName.trim() || input.templateName.length > 512) {
      throw new WhatsAppApiError("A valid WhatsApp template name is required.", {
        code: "INVALID_TEMPLATE",
      });
    }
    if (!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(input.languageCode)) {
      throw new WhatsAppApiError("Template language must be a Meta language code such as en_US.", {
        code: "INVALID_TEMPLATE_LANGUAGE",
      });
    }
    const components: WhatsAppTemplateComponent[] = input.components ?? [];
    return this.withAccount(input, async (account, client) => {
      const response = await client.postJson<MetaSendResponse>(
        `${account.phoneNumberId}/messages`,
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "template",
          template: {
            name: input.templateName,
            language: { code: input.languageCode },
            ...(components.length > 0 ? { components } : {}),
          },
        },
        "send_template_message",
      );
      return parseSendResponse(response, this.now());
    });
  }

  async sendMediaMessage(input: SendMediaMessageInput): Promise<SendMessageResult> {
    const to = normalizeRecipient(input.to);
    const mediaType: WhatsAppMediaType = input.mediaType;
    const hasId = Boolean(input.mediaId?.trim());
    const hasLink = Boolean(input.link?.trim());
    if (hasId === hasLink) {
      throw new WhatsAppApiError("Provide exactly one of mediaId or link for a media message.", {
        code: "INVALID_MEDIA_SOURCE",
      });
    }
    if (input.link && !/^https:\/\//i.test(input.link)) {
      throw new WhatsAppApiError("Media links must use HTTPS.", { code: "INVALID_MEDIA_LINK" });
    }
    if (input.caption && input.caption.length > 1024) {
      throw new WhatsAppApiError("Media captions are limited to 1024 characters.", {
        code: "CAPTION_TOO_LONG",
      });
    }
    if (mediaType === "sticker" && !hasId) {
      throw new WhatsAppApiError("Sticker messages require a media ID.", {
        code: "STICKER_REQUIRES_MEDIA_ID",
      });
    }

    const mediaObject: Record<string, unknown> = hasId
      ? { id: input.mediaId!.trim() }
      : { link: input.link!.trim() };
    if (input.caption && mediaType !== "audio" && mediaType !== "sticker") {
      mediaObject.caption = input.caption;
    }
    if (mediaType === "document" && input.filename) {
      mediaObject.filename = input.filename.slice(0, 255);
    }

    return this.withAccount(input, async (account, client) => {
      const response = await client.postJson<MetaSendResponse>(
        `${account.phoneNumberId}/messages`,
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: mediaType,
          [mediaType]: mediaObject,
        },
        "send_media_message",
      );
      return parseSendResponse(response, this.now());
    });
  }

  async uploadMedia(input: UploadMediaInput): Promise<UploadedWhatsAppMedia> {
    return this.withAccount(input, async (account, client) => {
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      const arrayBuffer = input.bytes.buffer.slice(
        input.bytes.byteOffset,
        input.bytes.byteOffset + input.bytes.byteLength,
      ) as ArrayBuffer;
      form.append("file", new Blob([arrayBuffer], { type: input.mimeType }), input.fileName);
      const response = await client.postForm<{ id?: string }>(
        `${account.phoneNumberId}/media`,
        form,
        "upload_media",
      );
      if (!response.id) {
        throw new WhatsAppApiError("Meta did not return a media ID.", {
          code: "MEDIA_ID_MISSING",
        });
      }
      return {
        mediaId: response.id,
        mimeType: input.mimeType,
        fileName: input.fileName,
        size: input.bytes.byteLength,
      };
    });
  }

  async sendLocationMessage(input: SendLocationMessageInput): Promise<SendMessageResult> {
    const to = normalizeRecipient(input.to);
    if (
      !Number.isFinite(input.latitude)
      || input.latitude < -90
      || input.latitude > 90
      || !Number.isFinite(input.longitude)
      || input.longitude < -180
      || input.longitude > 180
    ) {
      throw new WhatsAppApiError("A valid latitude and longitude are required.", {
        code: "INVALID_LOCATION",
      });
    }
    return this.withAccount(input, async (account, client) => {
      const response = await client.postJson<MetaSendResponse>(
        `${account.phoneNumberId}/messages`,
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "location",
          location: {
            latitude: input.latitude,
            longitude: input.longitude,
            ...(input.name ? { name: input.name } : {}),
            ...(input.address ? { address: input.address } : {}),
          },
        },
        "send_location_message",
      );
      return parseSendResponse(response, this.now());
    });
  }

  async listMessageTemplates(input: ListMessageTemplatesInput): Promise<MetaMessageTemplate[]> {
    return this.withAccount(input, async (account, client) => {
      const response = await client.getJson<{ data?: MetaMessageTemplate[] }>(
        `${account.businessAccountId}/message_templates`,
        {
          fields: "id,name,language,category,status,components,quality_score,rejected_reason",
          limit: 200,
        },
        "list_message_templates",
      );
      return Array.isArray(response.data) ? response.data : [];
    });
  }

  async getMediaUrl(input: GetMediaUrlInput): Promise<WhatsAppMediaInfo> {
    return this.withAccount(input, async (account, client) => {
      const response = await client.getJson<MetaMediaResponse>(
        input.mediaId,
        { phone_number_id: account.phoneNumberId },
        "get_media_url",
      );
      if (!response.url) {
        throw new WhatsAppApiError("Meta did not return a media URL.", {
          code: "MEDIA_URL_MISSING",
        });
      }
      return {
        id: response.id ?? input.mediaId,
        url: response.url,
        mimeType: response.mime_type ?? null,
        sha256: response.sha256 ?? null,
        fileSize: parseFileSize(response.file_size),
      };
    });
  }

  async downloadMedia(input: GetMediaUrlInput): Promise<WhatsAppDownloadedMedia> {
    return this.withAccount(input, async (account, client) => {
      const response = await client.getJson<MetaMediaResponse>(
        input.mediaId,
        { phone_number_id: account.phoneNumberId },
        "get_media_url",
      );
      if (!response.url) {
        throw new WhatsAppApiError("Meta did not return a media URL.", {
          code: "MEDIA_URL_MISSING",
        });
      }
      const bytes = await client.getBinary(response.url, "download_media");
      return {
        bytes,
        mimeType: response.mime_type ?? null,
        sha256: response.sha256 ?? null,
        fileSize: parseFileSize(response.file_size),
      };
    });
  }

  async registerPhoneNumber(input: {
    organizationId: string;
    accountId: string;
    pin: string;
  }): Promise<void> {
    if (!/^\d{6}$/.test(input.pin)) {
      throw new WhatsAppApiError("A 6-digit WhatsApp registration PIN is required.", {
        code: "INVALID_REGISTRATION_PIN",
        httpStatus: 400,
      });
    }
    return this.withAccount(input, async (account, client) => {
      await client.postJson(
        `${account.phoneNumberId}/register`,
        { messaging_product: "whatsapp", pin: input.pin },
        "register_phone_number",
      );
    });
  }

  async getAccountDetails(input: GetAccountDetailsInput): Promise<WhatsAppAccountDetails> {
    return this.withAccount(input, async (account, client) => {
      const response = await client.getJson<MetaPhoneNumberResponse>(
        account.phoneNumberId,
        {
          fields: "id,display_phone_number,verified_name,quality_rating,status,code_verification_status",
        },
        "get_account_details",
      );
      return {
        id: response.id ?? account.phoneNumberId,
        displayPhoneNumber: response.display_phone_number ?? null,
        verifiedName: response.verified_name ?? null,
        qualityRating: response.quality_rating ?? null,
        status: response.status ?? null,
        codeVerificationStatus: response.code_verification_status ?? null,
      };
    });
  }

  async validateAccountConnection(
    input: GetAccountDetailsInput,
  ): Promise<ValidateAccountConnectionResult> {
    const store = this.getAccountStore();
    try {
      const details = await this.getAccountDetails(input);
      const valid = !details.status || details.status.toUpperCase() === "CONNECTED";
      await store.updateConnectionStatus(
        input.organizationId,
        input.accountId,
        valid ? "connected" : "error",
      ).catch((error: unknown) => {
        whatsappLogger.error("account_status_update_failed", {
          organizationId: input.organizationId,
          accountId: input.accountId,
          reason: error instanceof Error ? error.message : "unknown",
        });
      });
      return { valid, details };
    } catch (error) {
      const expired = error instanceof WhatsAppApiError
        && (error.httpStatus === 401 || String(error.metaCode) === "190");
      await store.updateConnectionStatus(
        input.organizationId,
        input.accountId,
        expired ? "expired" : "error",
      ).catch(() => undefined);
      throw error;
    }
  }
}

/** Convenience factory for route handlers. */
export function createWhatsAppService(
  dependencies: WhatsAppServiceDependencies = {},
): WhatsAppService {
  return new WhatsAppService(dependencies);
}
