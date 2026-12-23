// Server-only configuration. Never import this module from a client component.
import { WhatsAppConfigurationError } from "@/lib/whatsapp/errors";

export type WhatsAppConfig = {
  appId: string;
  appSecret: string;
  graphApiVersion: string;
  graphApiBaseUrl: string;
  webhookVerifyToken: string;
  webhookUrl: string | null;
  embeddedSignupConfigId: string | null;
  credentialEncryptionKey: Buffer;
  credentialKeyVersion: number;
  requestTimeoutMs: number;
  maxRetries: number;
};

type EnvRecord = Record<string, string | undefined>;

function required(env: EnvRecord, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new WhatsAppConfigurationError(
      `${name} is missing. Configure it as a server-only environment variable.`,
    );
  }
  return value;
}

function decodeEncryptionKey(value: string): Buffer {
  const key = /^[0-9a-fA-F]{64}$/.test(value)
    ? Buffer.from(value, "hex")
    : Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new WhatsAppConfigurationError(
      "WHATSAPP_CREDENTIAL_ENCRYPTION_KEY must be 32 bytes encoded as base64 or 64 hex characters.",
    );
  }
  return key;
}

function boundedInteger(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number {
  if (!value?.trim()) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new WhatsAppConfigurationError(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

/**
 * Pure parser for tests and for server startup validation.
 * It never logs or returns the app secret or encryption key.
 */
export function parseWhatsAppConfig(env: EnvRecord = process.env): WhatsAppConfig {
  const graphApiVersion = required(env, "META_GRAPH_API_VERSION");
  if (!/^v\d+\.\d+$/.test(graphApiVersion)) {
    throw new WhatsAppConfigurationError(
      "META_GRAPH_API_VERSION must look like v23.0 (the version shown in your Meta app).",
    );
  }

  const webhookUrl = env.META_WEBHOOK_URL?.trim() || null;
  if (webhookUrl && !/^https?:\/\//i.test(webhookUrl)) {
    throw new WhatsAppConfigurationError("META_WEBHOOK_URL must be an absolute HTTP(S) URL.");
  }

  return {
    appId: required(env, "META_APP_ID"),
    appSecret: required(env, "META_APP_SECRET"),
    graphApiVersion,
    graphApiBaseUrl: (env.META_GRAPH_API_BASE_URL?.trim() || "https://graph.facebook.com").replace(/\/+$/, ""),
    webhookVerifyToken: required(env, "META_WEBHOOK_VERIFY_TOKEN"),
    webhookUrl,
    embeddedSignupConfigId: env.META_ES_CONFIG_ID?.trim() || null,
    credentialEncryptionKey: decodeEncryptionKey(required(env, "WHATSAPP_CREDENTIAL_ENCRYPTION_KEY")),
    credentialKeyVersion: boundedInteger(
      env.WHATSAPP_CREDENTIAL_KEY_VERSION,
      1,
      1,
      1_000_000,
      "WHATSAPP_CREDENTIAL_KEY_VERSION",
    ),
    requestTimeoutMs: boundedInteger(
      env.WHATSAPP_REQUEST_TIMEOUT_MS,
      15_000,
      1_000,
      60_000,
      "WHATSAPP_REQUEST_TIMEOUT_MS",
    ),
    maxRetries: boundedInteger(env.WHATSAPP_MAX_RETRIES, 2, 0, 5, "WHATSAPP_MAX_RETRIES"),
  };
}

let cachedConfig: WhatsAppConfig | null = null;

export function getWhatsAppConfig(): WhatsAppConfig {
  cachedConfig ??= parseWhatsAppConfig();
  return cachedConfig;
}

/** Test helper: clears the process-level config cache. */
export function resetWhatsAppConfigForTests(): void {
  cachedConfig = null;
}
