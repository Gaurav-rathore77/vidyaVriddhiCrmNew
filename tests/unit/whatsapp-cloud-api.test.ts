import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decryptAccessToken,
  encryptAccessToken,
  hmacSha256Hex,
} from "@/lib/whatsapp/crypto";
import { parseWhatsAppConfig, type WhatsAppConfig } from "@/lib/whatsapp/config";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { getConversationPermissions } from "@/lib/whatsapp/conversation-permissions";
import { validateOutgoingMedia, WhatsAppMediaError } from "@/lib/whatsapp/media";
import { parseAutomationConfig } from "@/lib/whatsapp/automation-catalog";
import { checkRateLimit } from "@/lib/rate-limit";
import { mapMetaTemplateStatus, templateVariableCount } from "@/lib/whatsapp/template-status";
import { evaluateOutboundPolicy, nextServiceWindow } from "@/lib/whatsapp/messaging-policy";
import { WhatsAppService } from "@/lib/whatsapp/service";
import {
  extractWebhookEvents,
  shouldAdvanceWhatsAppStatus,
  verifyMetaWebhookSignature,
  verifyWebhookChallenge,
} from "@/lib/whatsapp/webhook";
import type { WhatsAppAccountRepository } from "@/lib/whatsapp/account-store";
import type { StoredWhatsAppAccount } from "@/lib/whatsapp/types";

const ORG_ID = "00000000-0000-0000-0000-000000000001";
const OTHER_ORG_ID = "00000000-0000-0000-0000-000000000002";
const ACCOUNT_ID = "00000000-0000-0000-0000-000000000040";
const ACCESS_TOKEN = "EAAB-test-access-token";
const KEY = Buffer.alloc(32, 7);

const silentLogger = { info() {}, warn() {}, error() {} };

const config: WhatsAppConfig = {
  appId: "meta-app-id",
  appSecret: "meta-app-secret",
  graphApiVersion: "v23.0",
  graphApiBaseUrl: "https://graph.example.test",
  webhookVerifyToken: "verify-token",
  webhookUrl: "https://crm.example.test/api/whatsapp/webhook",
  embeddedSignupConfigId: "embedded-signup-config",
  credentialEncryptionKey: KEY,
  credentialKeyVersion: 1,
  requestTimeoutMs: 1_000,
  maxRetries: 2,
};

function makeAccount(overrides: Partial<StoredWhatsAppAccount> = {}): StoredWhatsAppAccount {
  const encrypted = encryptAccessToken(ACCESS_TOKEN, KEY);
  return {
    id: ACCOUNT_ID,
    organizationId: ORG_ID,
    businessAccountId: "waba-1",
    phoneNumberId: "phone-number-1",
    displayPhoneNumber: "+91 98765 43210",
    verifiedName: "Test Business",
    connectionStatus: "connected",
    tokenExpiresAt: null,
    accessTokenCiphertext: encrypted.ciphertext,
    accessTokenIv: encrypted.iv,
    accessTokenTag: encrypted.tag,
    tokenKeyVersion: 1,
    ...overrides,
  };
}

class FakeAccountStore implements WhatsAppAccountRepository {
  updates: { organizationId: string; accountId: string; status: string }[] = [];
  constructor(private readonly account: StoredWhatsAppAccount = makeAccount()) {}

  async findById(organizationId: string, accountId: string) {
    if (organizationId !== this.account.organizationId || accountId !== this.account.id) return null;
    return this.account;
  }

  async findByPhoneNumberId(phoneNumberId: string) {
    return phoneNumberId === this.account.phoneNumberId ? this.account : null;
  }

  async updateConnectionStatus(organizationId: string, accountId: string, status: string) {
    this.updates.push({ organizationId, accountId, status });
  }
}

type FetchCall = { url: string; init: RequestInit };

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function makeFetch(
  handler: (url: string, init: RequestInit, callNumber: number) => Response | Promise<Response>,
) {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const requestInit = init ?? {};
    calls.push({ url, init: requestInit });
    return handler(url, requestInit, calls.length);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function makeService(
  fetchImpl: typeof fetch,
  options: {
    store?: FakeAccountStore;
    configOverrides?: Partial<WhatsAppConfig>;
  } = {},
) {
  return new WhatsAppService({
    accountStore: options.store ?? new FakeAccountStore(),
    config: { ...config, ...options.configOverrides },
    fetchImpl,
    sleepImpl: async () => {},
    logger: silentLogger,
    now: () => new Date("2026-12-24T10:00:00.000Z"),
  });
}

function authorizationHeader(init: RequestInit): string | undefined {
  return (init.headers as Record<string, string> | undefined)?.Authorization;
}

test("config parser validates server-only Meta settings", () => {
  const env = {
    META_APP_ID: "app-id",
    META_APP_SECRET: "app-secret",
    META_GRAPH_API_VERSION: "v23.0",
    META_WEBHOOK_VERIFY_TOKEN: "verify-me",
    META_WEBHOOK_URL: "https://crm.example.test/api/whatsapp/webhook",
    WHATSAPP_CREDENTIAL_ENCRYPTION_KEY: KEY.toString("base64"),
  };
  const parsed = parseWhatsAppConfig(env);
  assert.equal(parsed.graphApiVersion, "v23.0");
  assert.equal(parsed.credentialEncryptionKey.length, 32);
  assert.equal(parsed.requestTimeoutMs, 15_000);
  assert.throws(
    () => parseWhatsAppConfig({ ...env, META_GRAPH_API_VERSION: "23" }),
    /META_GRAPH_API_VERSION/,
  );
  assert.throws(
    () => parseWhatsAppConfig({ ...env, WHATSAPP_CREDENTIAL_ENCRYPTION_KEY: "short" }),
    /32 bytes/,
  );
});

test("access tokens round-trip through AES-256-GCM and reject a wrong key", () => {
  const encrypted = encryptAccessToken(ACCESS_TOKEN, KEY, 3);
  assert.equal(encrypted.keyVersion, 3);
  assert.equal(decryptAccessToken(encrypted, KEY), ACCESS_TOKEN);
  assert.throws(
    () => decryptAccessToken(encrypted, Buffer.alloc(32, 9)),
    /could not decrypt/i,
  );
});

test("sendTextMessage uses the account phone_number_id and never claims delivery", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({
    messaging_product: "whatsapp",
    contacts: [{ input: "919876543210", wa_id: "919876543210" }],
    messages: [{ id: "wamid.text.1" }],
  }));
  const service = makeService(fetchImpl);
  const result = await service.sendTextMessage({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    to: "+91 98765 43210",
    text: "Hello from the CRM",
  });

  assert.equal(result.messageId, "wamid.text.1");
  assert.equal(result.waId, "919876543210");
  assert.equal(result.providerStatus, null);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, "/v23.0/phone-number-1/messages");
  assert.equal(authorizationHeader(calls[0].init), `Bearer ${ACCESS_TOKEN}`);
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.to, "+919876543210");
  assert.deepEqual(body.text, { preview_url: false, body: "Hello from the CRM" });
});

test("sendTemplateMessage sends an approved template shape", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({
    messaging_product: "whatsapp",
    contacts: [{ wa_id: "919876543210" }],
    messages: [{ id: "wamid.template.1", message_status: "accepted" }],
  }));
  const service = makeService(fetchImpl);
  const result = await service.sendTemplateMessage({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    to: "919876543210",
    templateName: "application_update",
    languageCode: "en_US",
    components: [{ type: "body", parameters: [{ type: "text", text: "Ananya" }] }],
  });

  assert.equal(result.messageId, "wamid.template.1");
  assert.equal(result.providerStatus, "accepted");
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.type, "template");
  assert.deepEqual(body.template.language, { code: "en_US" });
  assert.equal(body.template.name, "application_update");
  assert.equal(body.template.components[0].type, "body");
});

test("sendMediaMessage supports image IDs and document links", async () => {
  const { fetchImpl, calls } = makeFetch((_url, _init, callNumber) => jsonResponse({
    messaging_product: "whatsapp",
    messages: [{ id: `wamid.media.${callNumber}` }],
  }));
  const service = makeService(fetchImpl);

  await service.sendMediaMessage({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    to: "919876543210",
    mediaType: "image",
    mediaId: "media-image-1",
    caption: "Campus photo",
  });
  let body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.type, "image");
  assert.deepEqual(body.image, { id: "media-image-1", caption: "Campus photo" });

  await service.sendMediaMessage({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    to: "919876543210",
    mediaType: "document",
    link: "https://files.example.test/brochure.pdf",
    filename: "brochure.pdf",
    caption: "Brochure",
  });
  body = JSON.parse(String(calls[1].init.body));
  assert.equal(body.type, "document");
  assert.deepEqual(body.document, {
    link: "https://files.example.test/brochure.pdf",
    caption: "Brochure",
    filename: "brochure.pdf",
  });

  await assert.rejects(
    () => service.sendMediaMessage({
      organizationId: ORG_ID,
      accountId: ACCOUNT_ID,
      to: "919876543210",
      mediaType: "sticker",
      link: "https://files.example.test/sticker.webp",
    }),
    /Sticker messages require a media ID/,
  );
});

test("outgoing media validation checks MIME, magic bytes, size and filename", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const image = validateOutgoingMedia({
    bytes: jpeg,
    mimeType: "image/jpeg",
    fileName: "../../Student Photo.jpg",
  });
  assert.equal(image.kind, "image");
  assert.equal(image.mimeType, "image/jpeg");
  assert.equal(image.fileName.includes("/"), false);
  assert.equal(image.fileName.includes(".."), false);
  assert.match(image.fileName, /\.jpg$/);

  const pdf = new TextEncoder().encode("%PDF-1.7\nbody");
  assert.equal(
    validateOutgoingMedia({ bytes: pdf, mimeType: "application/pdf", fileName: "offer.pdf" }).kind,
    "document",
  );

  const ogg = new TextEncoder().encode("OggS-voice-message");
  assert.equal(
    validateOutgoingMedia({ bytes: ogg, mimeType: "audio/ogg", fileName: "voice.ogg" }).kind,
    "audio",
  );

  const mp4 = new Uint8Array(16);
  mp4.set([0, 0, 0, 0], 0);
  mp4.set(new TextEncoder().encode("ftyp"), 4);
  mp4.set(new TextEncoder().encode("isom"), 8);
  assert.equal(
    validateOutgoingMedia({ bytes: mp4, mimeType: "video/mp4", fileName: "clip.mp4" }).kind,
    "video",
  );

  assert.throws(
    () => validateOutgoingMedia({ bytes: jpeg, mimeType: "image/png", fileName: "wrong.png" }),
    (error: unknown) => error instanceof WhatsAppMediaError && error.code === "MEDIA_TYPE_MISMATCH",
  );
  assert.throws(
    () => validateOutgoingMedia({ bytes: new Uint8Array([1, 2, 3]), mimeType: "application/zip", fileName: "x.zip" }),
    (error: unknown) => error instanceof WhatsAppMediaError && error.code === "UNSUPPORTED_MEDIA_TYPE",
  );

  const oversized = new Uint8Array(5 * 1024 * 1024 + 1);
  oversized.set([0xff, 0xd8, 0xff]);
  assert.throws(
    () => validateOutgoingMedia({ bytes: oversized, mimeType: "image/jpeg", fileName: "large.jpg" }),
    (error: unknown) => error instanceof WhatsAppMediaError && error.code === "MEDIA_TOO_LARGE",
  );
});

test("uploadMedia posts multipart form data to the account phone number", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ id: "media-upload-1" }));
  const service = makeService(fetchImpl);
  const result = await service.uploadMedia({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    mimeType: "image/jpeg",
    fileName: "photo.jpg",
  });

  assert.equal(result.mediaId, "media-upload-1");
  assert.equal(new URL(calls[0].url).pathname, "/v23.0/phone-number-1/media");
  assert.equal(authorizationHeader(calls[0].init), `Bearer ${ACCESS_TOKEN}`);
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers["Content-Type"], undefined);
  const form = calls[0].init.body as FormData;
  assert.equal(form.get("messaging_product"), "whatsapp");
  const file = form.get("file") as File;
  assert.equal(file.name, "photo.jpg");
  assert.equal(file.type, "image/jpeg");
});

test("sendLocationMessage sends coordinates and optional place details", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ messages: [{ id: "wamid.location.1" }] }));
  const service = makeService(fetchImpl);
  const result = await service.sendLocationMessage({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    to: "+919876543210",
    latitude: 18.5204,
    longitude: 73.8567,
    name: "Vidyavriddhi office",
    address: "Pune",
  });

  assert.equal(result.messageId, "wamid.location.1");
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.type, "location");
  assert.deepEqual(body.location, {
    latitude: 18.5204,
    longitude: 73.8567,
    name: "Vidyavriddhi office",
    address: "Pune",
  });
});

test("getMediaUrl scopes the media lookup to the account phone number", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({
    messaging_product: "whatsapp",
    url: "https://media.example.test/temporary",
    mime_type: "image/jpeg",
    sha256: "abc123",
    file_size: 4567,
    id: "media-1",
  }));
  const service = makeService(fetchImpl);
  const media = await service.getMediaUrl({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    mediaId: "media-1",
  });

  assert.equal(media.url, "https://media.example.test/temporary");
  assert.equal(media.mimeType, "image/jpeg");
  assert.equal(media.fileSize, 4567);
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, "/v23.0/media-1");
  assert.equal(url.searchParams.get("phone_number_id"), "phone-number-1");
  assert.equal(authorizationHeader(calls[0].init), `Bearer ${ACCESS_TOKEN}`);
});

test("downloadMedia fetches the temporary URL with the bearer token", async () => {
  const { fetchImpl, calls } = makeFetch((url) => {
    if (url.includes("media-1")) {
      return jsonResponse({
        url: "https://media.example.test/file",
        mime_type: "image/png",
        sha256: "hash",
        file_size: 3,
        id: "media-1",
      });
    }
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  });
  const service = makeService(fetchImpl);
  const downloaded = await service.downloadMedia({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    mediaId: "media-1",
  });

  assert.deepEqual([...downloaded.bytes], [1, 2, 3]);
  assert.equal(downloaded.mimeType, "image/png");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, "https://media.example.test/file");
  assert.equal(authorizationHeader(calls[1].init), `Bearer ${ACCESS_TOKEN}`);
});

test("send retries a 429 but does not retry a 500", async () => {
  const sleeps: number[] = [];
  const rateLimited = makeFetch((_url, _init, callNumber) => callNumber === 1
    ? jsonResponse({ error: { message: "Rate limited", code: 4 } }, 429, { "retry-after": "0" })
    : jsonResponse({ messages: [{ id: "wamid.after.retry" }] }));
  const service = new WhatsAppService({
    accountStore: new FakeAccountStore(),
    config,
    fetchImpl: rateLimited.fetchImpl,
    sleepImpl: async (ms) => { sleeps.push(ms); },
    logger: silentLogger,
  });
  const result = await service.sendTextMessage({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    to: "919876543210",
    text: "Retry me",
  });
  assert.equal(result.messageId, "wamid.after.retry");
  assert.equal(rateLimited.calls.length, 2);
  assert.equal(sleeps.length, 1);

  const serverError = makeFetch(() => jsonResponse({
    error: { message: "Meta exploded", code: 2, fbtrace_id: "trace-1" },
  }, 500));
  const failingService = makeService(serverError.fetchImpl);
  await assert.rejects(
    () => failingService.sendTextMessage({
      organizationId: ORG_ID,
      accountId: ACCOUNT_ID,
      to: "919876543210",
      text: "Do not duplicate",
    }),
    (error: unknown) => error instanceof WhatsAppApiError
      && error.metaCode === 2
      && error.fbtraceId === "trace-1",
  );
  assert.equal(serverError.calls.length, 1);
});

test("safe GET requests retry transient 5xx failures", async () => {
  const { fetchImpl, calls } = makeFetch((_url, _init, callNumber) => callNumber === 1
    ? jsonResponse({ error: { message: "Try again" } }, 503)
    : jsonResponse({ id: "phone-number-1", status: "CONNECTED" }));
  const service = makeService(fetchImpl);
  const details = await service.getAccountDetails({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
  });
  assert.equal(details.status, "CONNECTED");
  assert.equal(calls.length, 2);
});

test("timeouts abort the request and surface a TIMEOUT error", async () => {
  const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      reject(new DOMException("Aborted", "AbortError"));
    });
  })) as typeof fetch;
  const service = makeService(hangingFetch, { configOverrides: { requestTimeoutMs: 20, maxRetries: 0 } });
  await assert.rejects(
    () => service.sendTextMessage({
      organizationId: ORG_ID,
      accountId: ACCOUNT_ID,
      to: "919876543210",
      text: "Timeout",
    }),
    (error: unknown) => error instanceof WhatsAppApiError && error.code === "TIMEOUT",
  );
});

test("validateAccountConnection updates tenant status without exposing a token", async () => {
  const store = new FakeAccountStore();
  const { fetchImpl } = makeFetch(() => jsonResponse({
    id: "phone-number-1",
    display_phone_number: "919876543210",
    verified_name: "Test Business",
    quality_rating: "GREEN",
    status: "CONNECTED",
  }));
  const service = makeService(fetchImpl, { store });
  const result = await service.validateAccountConnection({
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
  });
  assert.equal(result.valid, true);
  assert.equal(result.details.qualityRating, "GREEN");
  assert.deepEqual(store.updates, [{
    organizationId: ORG_ID,
    accountId: ACCOUNT_ID,
    status: "connected",
  }]);
});

test("an expired token is rejected and marked expired before any Graph call", async () => {
  const store = new FakeAccountStore(makeAccount({
    tokenExpiresAt: "2026-12-24T09:00:00.000Z",
  }));
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ messages: [{ id: "never" }] }));
  const service = makeService(fetchImpl, { store });
  await assert.rejects(
    () => service.sendTextMessage({
      organizationId: ORG_ID,
      accountId: ACCOUNT_ID,
      to: "919876543210",
      text: "Expired",
    }),
    (error: unknown) => error instanceof WhatsAppApiError && error.code === "TOKEN_EXPIRED",
  );
  assert.equal(calls.length, 0);
  assert.equal(store.updates[0]?.status, "expired");
});

test("a different tenant cannot load another organization's account", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({ messages: [{ id: "never" }] }));
  const service = makeService(fetchImpl);
  await assert.rejects(
    () => service.sendTextMessage({
      organizationId: OTHER_ORG_ID,
      accountId: ACCOUNT_ID,
      to: "919876543210",
      text: "Wrong tenant",
    }),
    (error: unknown) => error instanceof WhatsAppApiError && error.code === "ACCOUNT_NOT_FOUND",
  );
  assert.equal(calls.length, 0);
});

test("webhook signatures are verified with the Meta app secret", () => {
  const rawBody = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const signature = `sha256=${hmacSha256Hex("meta-app-secret", rawBody)}`;
  assert.equal(verifyMetaWebhookSignature(rawBody, signature, "meta-app-secret"), true);
  assert.equal(verifyMetaWebhookSignature(rawBody, signature, "wrong-secret"), false);
  assert.equal(verifyMetaWebhookSignature(rawBody, null, "meta-app-secret"), false);
});

test("team inbox permissions map existing organization roles", () => {
  for (const role of ["owner", "admin"]) {
    const admin = getConversationPermissions({
      role,
      userId: "user-1",
      assignedUserId: "user-2",
    });
    assert.equal(admin.canManageAll, true);
    assert.equal(admin.canAssignOthers, true);
    assert.equal(admin.canChangeStatus, true);
  }

  const unassignedMember = getConversationPermissions({
    role: "member",
    userId: "user-1",
    assignedUserId: null,
  });
  assert.equal(unassignedMember.canManageAll, false);
  assert.equal(unassignedMember.canAssignSelf, true);
  assert.equal(unassignedMember.canAssignOthers, false);
  assert.equal(unassignedMember.canChangeStatus, false);

  const assignedMember = getConversationPermissions({
    role: "member",
    userId: "user-1",
    assignedUserId: "user-1",
  });
  assert.equal(assignedMember.canUnassign, true);
  assert.equal(assignedMember.canChangeStatus, true);

  const otherMembersConversation = getConversationPermissions({
    role: "member",
    userId: "user-1",
    assignedUserId: "user-2",
  });
  assert.equal(otherMembersConversation.canAssignSelf, false);
  assert.equal(otherMembersConversation.canUnassign, false);
  assert.equal(otherMembersConversation.canChangeStatus, false);
});

test("Meta template status is the only source of local approval", () => {
  assert.equal(mapMetaTemplateStatus("APPROVED"), "approved");
  assert.equal(mapMetaTemplateStatus("PENDING"), "pending");
  assert.equal(mapMetaTemplateStatus("REJECTED"), "rejected");
  assert.equal(mapMetaTemplateStatus("PAUSED"), "paused");
  assert.equal(mapMetaTemplateStatus("DISABLED"), "disabled");
  assert.equal(mapMetaTemplateStatus("SOMETHING_NEW"), "pending");
  assert.equal(
    templateVariableCount([
      { type: "BODY", text: "Hello {{1}}, your {{2}} is ready." },
    ]),
    2,
  );
});

test("automation configuration is validated and merged with defaults", () => {
  const keyword = parseAutomationConfig("keyword_response", {
    keywords: ["fees", "admission"],
    replyText: "A counsellor will help.",
  });
  assert.deepEqual(keyword.keywords, ["fees", "admission"]);
  assert.equal(keyword.replyText, "A counsellor will help.");

  const followUp = parseAutomationConfig("follow_up_reminder", {
    followUp: { dueInHours: 48, title: "Call the parent", priority: "High" },
  });
  assert.equal(followUp.followUp?.dueInHours, 48);

  assert.throws(
    () => parseAutomationConfig("business_hours_response", {
      businessHours: { start: "9am", end: "18:00", timezone: "Asia/Kolkata", days: [1] },
    }),
    /Invalid automation configuration/,
  );
});

test("the rate limiter blocks after the configured limit and resets", () => {
  const key = `test:${Math.random()}`;
  assert.equal(checkRateLimit({ key, limit: 2, windowMs: 1_000, now: 1_000 }).allowed, true);
  assert.equal(checkRateLimit({ key, limit: 2, windowMs: 1_000, now: 1_000 }).allowed, true);
  const blocked = checkRateLimit({ key, limit: 2, windowMs: 1_000, now: 1_000 });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.retryAfterSeconds, 1);
  assert.equal(checkRateLimit({ key, limit: 2, windowMs: 1_000, now: 2_000 }).allowed, true);
});

test("outbound policy allows free-form messages only inside the 24-hour window", () => {
  const now = new Date("2026-12-24T10:00:00.000Z");
  assert.deepEqual(
    evaluateOutboundPolicy({
      kind: "text",
      now,
      serviceWindowExpiresAt: "2026-12-24T11:00:00.000Z",
      optInStatus: "unknown",
      leadOptIn: false,
      templateApproved: false,
    }),
    { allowed: true },
  );

  const closed = evaluateOutboundPolicy({
    kind: "media",
    now,
    serviceWindowExpiresAt: "2026-12-24T09:00:00.000Z",
    optInStatus: "opted_in",
    leadOptIn: true,
    templateApproved: false,
  });
  assert.equal(closed.allowed, false);
  if (!closed.allowed) assert.equal(closed.code, "TEMPLATE_REQUIRED");
});

test("template policy requires approval, opt-in, and respects opt-out", () => {
  const base = {
    kind: "template" as const,
    now: new Date("2026-12-24T10:00:00.000Z"),
    serviceWindowExpiresAt: null,
    optInStatus: "unknown" as const,
    leadOptIn: false,
    templateApproved: true,
  };

  const noOptIn = evaluateOutboundPolicy(base);
  assert.equal(noOptIn.allowed, false);
  if (!noOptIn.allowed) assert.equal(noOptIn.code, "OPT_IN_REQUIRED");

  assert.deepEqual(
    evaluateOutboundPolicy({ ...base, optInStatus: "opted_in" }),
    { allowed: true },
  );

  const notApproved = evaluateOutboundPolicy({
    ...base,
    optInStatus: "opted_in",
    templateApproved: false,
  });
  assert.equal(notApproved.allowed, false);
  if (!notApproved.allowed) assert.equal(notApproved.code, "TEMPLATE_NOT_APPROVED");

  const optedOut = evaluateOutboundPolicy({
    ...base,
    optInStatus: "opted_out",
    leadOptIn: true,
  });
  assert.equal(optedOut.allowed, false);
  if (!optedOut.allowed) assert.equal(optedOut.code, "OPTED_OUT");
});

test("service window extends from the latest inbound message and never shrinks", () => {
  assert.deepEqual(nextServiceWindow(null, "2026-12-24T10:00:00.000Z"), {
    lastInboundAt: "2026-12-24T10:00:00.000Z",
    serviceWindowExpiresAt: "2026-12-25T10:00:00.000Z",
  });
  assert.deepEqual(nextServiceWindow("2026-12-25T12:00:00.000Z", "2026-12-24T11:00:00.000Z"), {
    lastInboundAt: "2026-12-24T11:00:00.000Z",
    serviceWindowExpiresAt: "2026-12-25T12:00:00.000Z",
  });
});

test("delivery statuses advance but never downgrade", () => {
  assert.equal(shouldAdvanceWhatsAppStatus("sent", "delivered"), true);
  assert.equal(shouldAdvanceWhatsAppStatus("delivered", "read"), true);
  assert.equal(shouldAdvanceWhatsAppStatus("read", "delivered"), false);
  assert.equal(shouldAdvanceWhatsAppStatus("delivered", "sent"), false);
  assert.equal(shouldAdvanceWhatsAppStatus("sent", "failed"), true);
  assert.equal(shouldAdvanceWhatsAppStatus("failed", "read"), false);
});

test("webhook challenge requires both subscribe mode and the exact verify token", () => {
  assert.deepEqual(
    verifyWebhookChallenge({
      mode: "subscribe",
      token: "verify-token",
      challenge: "challenge-123",
      verifyToken: "verify-token",
    }),
    { ok: true, challenge: "challenge-123" },
  );
  assert.equal(verifyWebhookChallenge({
    mode: "subscribe",
    token: "wrong-token",
    challenge: "challenge-123",
    verifyToken: "verify-token",
  }).ok, false);
  assert.equal(verifyWebhookChallenge({
    mode: "unsubscribe",
    token: "verify-token",
    challenge: "challenge-123",
    verifyToken: "verify-token",
  }).ok, false);
});

test("webhook normalization strips expiring media URLs and identity hashes", () => {
  const payload = {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba-1",
      changes: [{
        field: "messages",
        value: {
          metadata: { phone_number_id: "phone-number-1" },
          contacts: [{ profile: { name: "Ananya" }, wa_id: "919876543210" }],
          messages: [{
            id: "wamid.media.1",
            from: "919876543210",
            type: "image",
            timestamp: "1766570000",
            image: {
              id: "media-123",
              mime_type: "image/jpeg",
              caption: "Photo",
              url: "https://lookaside.example.test/expiring-url",
            },
          }],
          statuses: [{
            id: "wamid.outbound.1",
            status: "failed",
            timestamp: "1766570001",
            recipient_identity_key_hash: "must-not-be-stored",
            errors: [{
              code: 131047,
              title: "Re-engagement required",
              message: "The customer service window is closed",
              error_data: { details: "Use an approved template" },
            }],
          }],
        },
      }],
    }],
  };

  const events = extractWebhookEvents(payload, "payload-hash");
  assert.equal(events.length, 2);

  const image = (events[0].message?.image ?? {}) as Record<string, unknown>;
  assert.equal(image.id, "media-123");
  assert.equal(image.url, undefined);

  assert.equal(events[1].status?.recipient_identity_key_hash, undefined);
  assert.equal(events[1].status?.status, "failed");
  const errors = events[1].status?.errors as Record<string, unknown>[] | undefined;
  assert.equal(errors?.[0]?.code, 131047);
});

test("webhook events are normalized per message and status for deduplication", () => {
  const payload = {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba-1",
      changes: [{
        field: "messages",
        value: {
          metadata: { phone_number_id: "phone-number-1" },
          contacts: [{ profile: { name: "Ananya" }, wa_id: "919876543210" }],
          messages: [{
            id: "wamid.inbound.1",
            from: "919876543210",
            type: "text",
            text: { body: "Hello" },
            timestamp: "1766570000",
          }],
          statuses: [{
            id: "wamid.outbound.1",
            status: "delivered",
            timestamp: "1766570001",
          }],
        },
      }],
    }],
  };
  const events = extractWebhookEvents(payload, "payload-hash");
  assert.equal(events.length, 2);
  assert.equal(events[0].eventKey, "message:wamid.inbound.1");
  assert.equal(events[0].kind, "inbound_message");
  assert.equal(events[0].phoneNumberId, "phone-number-1");
  assert.equal(events[0].contactProfileName, "Ananya");
  assert.equal(events[1].eventKey, "status:wamid.outbound.1:delivered:1766570001");
  assert.equal(events[1].kind, "message_status");
});
