// Server-only Embedded Signup Graph operations.
import { getWhatsAppConfig, type WhatsAppConfig } from "@/lib/whatsapp/config";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { GraphApiClient, toGraphError, type MetaErrorEnvelope } from "@/lib/whatsapp/graph-client";
import { whatsappLogger, type WhatsAppLogger } from "@/lib/whatsapp/logger";

export type EmbeddedSignupDependencies = {
  config?: WhatsAppConfig;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: WhatsAppLogger;
};

export type ExchangedBusinessToken = {
  accessToken: string;
  tokenType: string;
  expiresIn: number | null;
};

export type MetaWabaPhoneNumber = {
  id: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  status: string | null;
  codeVerificationStatus: string | null;
};

type RawPhoneNumber = {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  status?: string;
  code_verification_status?: string;
};

function configFrom(deps: EmbeddedSignupDependencies): WhatsAppConfig {
  return deps.config ?? getWhatsAppConfig();
}

function tokenClient(
  accessToken: string,
  deps: EmbeddedSignupDependencies,
  context: { organizationId: string; phoneNumberId?: string },
): GraphApiClient {
  const config = configFrom(deps);
  return new GraphApiClient({
    accessToken,
    apiVersion: config.graphApiVersion,
    baseUrl: config.graphApiBaseUrl,
    timeoutMs: config.requestTimeoutMs,
    maxRetries: config.maxRetries,
    fetchImpl: deps.fetchImpl,
    sleepImpl: deps.sleepImpl,
    logger: deps.logger,
    context,
  });
}

/**
 * Exchanges the short-lived code returned by FB.login for a customer-scoped
 * business token. The code is single-use, so this deliberately does not retry.
 */
export async function exchangeEmbeddedSignupCode(
  code: string,
  deps: EmbeddedSignupDependencies = {},
): Promise<ExchangedBusinessToken> {
  const config = configFrom(deps);
  const logger = deps.logger ?? whatsappLogger;
  const url = new URL(`${config.graphApiBaseUrl}/${config.graphApiVersion}/oauth/access_token`);
  url.searchParams.set("client_id", config.appId);
  url.searchParams.set("client_secret", config.appSecret);
  url.searchParams.set("code", code);

  const startedAt = Date.now();
  let response: Response;
  try {
    response = await (deps.fetchImpl ?? fetch)(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(config.requestTimeoutMs),
      cache: "no-store",
    });
  } catch (cause) {
    throw new WhatsAppApiError("Could not reach Meta to exchange the signup code.", {
      code: "TOKEN_EXCHANGE_NETWORK",
      transient: true,
      cause,
    });
  }

  const text = await response.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? JSON.parse(text) as Record<string, unknown> : {};
  } catch {
    payload = {};
  }
  logger.info("embedded_signup_code_exchange", {
    status: response.status,
    durationMs: Date.now() - startedAt,
  });

  if (!response.ok) {
    throw toGraphError(response.status, payload as MetaErrorEnvelope);
  }
  const accessToken = typeof payload.access_token === "string" ? payload.access_token : null;
  if (!accessToken) {
    throw new WhatsAppApiError("Meta did not return a business token.", {
      code: "TOKEN_EXCHANGE_FAILED",
    });
  }
  const expiresIn = Number(payload.expires_in);
  return {
    accessToken,
    tokenType: typeof payload.token_type === "string" ? payload.token_type : "bearer",
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : null,
  };
}

export async function listWabaPhoneNumbers(input: {
  organizationId: string;
  wabaId: string;
  accessToken: string;
  deps?: EmbeddedSignupDependencies;
}): Promise<MetaWabaPhoneNumber[]> {
  const client = tokenClient(input.accessToken, input.deps ?? {}, {
    organizationId: input.organizationId,
  });
  const response = await client.getJson<{ data?: RawPhoneNumber[] }>(
    `${input.wabaId}/phone_numbers`,
    {
      fields: "id,display_phone_number,verified_name,quality_rating,status,code_verification_status",
      limit: 100,
    },
    "list_waba_phone_numbers",
  );
  return (response.data ?? [])
    .filter((phone): phone is RawPhoneNumber & { id: string } => typeof phone.id === "string" && phone.id.length > 0)
    .map((phone) => ({
      id: phone.id,
      displayPhoneNumber: phone.display_phone_number ?? null,
      verifiedName: phone.verified_name ?? null,
      qualityRating: phone.quality_rating ?? null,
      status: phone.status ?? null,
      codeVerificationStatus: phone.code_verification_status ?? null,
    }));
}

export function selectVerifiedPhoneNumber(
  phoneNumbers: MetaWabaPhoneNumber[],
  requestedPhoneNumberId: string | null,
): MetaWabaPhoneNumber {
  if (requestedPhoneNumberId) {
    const selected = phoneNumbers.find((phone) => phone.id === requestedPhoneNumberId);
    if (selected) return selected;
    throw new WhatsAppApiError(
      "Meta did not confirm that the selected phone number belongs to the authorized WABA.",
      { code: "PHONE_NUMBER_NOT_VERIFIED", httpStatus: 400 },
    );
  }
  if (phoneNumbers.length === 1) return phoneNumbers[0];
  if (phoneNumbers.length === 0) {
    throw new WhatsAppApiError("The authorized WABA has no phone numbers.", {
      code: "NO_PHONE_NUMBER_FOUND",
      httpStatus: 400,
    });
  }
  throw new WhatsAppApiError(
    "Multiple phone numbers are available. Select a phone number in the Embedded Signup flow.",
    { code: "PHONE_NUMBER_REQUIRED", httpStatus: 409 },
  );
}

export async function subscribeAppToWaba(input: {
  organizationId: string;
  wabaId: string;
  accessToken: string;
  deps?: EmbeddedSignupDependencies;
}): Promise<void> {
  const client = tokenClient(input.accessToken, input.deps ?? {}, {
    organizationId: input.organizationId,
  });
  const response = await client.postJson<{ success?: boolean }>(
    `${input.wabaId}/subscribed_apps`,
    {},
    "subscribe_app_to_waba",
  );
  if (response.success !== true) {
    throw new WhatsAppApiError("Meta did not confirm the webhook subscription.", {
      code: "WEBHOOK_SUBSCRIPTION_FAILED",
    });
  }
}

export async function unsubscribeAppFromWaba(input: {
  organizationId: string;
  wabaId: string;
  accessToken: string;
  deps?: EmbeddedSignupDependencies;
}): Promise<void> {
  const client = tokenClient(input.accessToken, input.deps ?? {}, {
    organizationId: input.organizationId,
  });
  await client.deleteJson(`${input.wabaId}/subscribed_apps`, "unsubscribe_app_from_waba");
}

export async function getPhoneNumberStatus(input: {
  organizationId: string;
  phoneNumberId: string;
  accessToken: string;
  deps?: EmbeddedSignupDependencies;
}): Promise<string | null> {
  const client = tokenClient(input.accessToken, input.deps ?? {}, {
    organizationId: input.organizationId,
    phoneNumberId: input.phoneNumberId,
  });
  const response = await client.getJson<{ status?: string }>(
    input.phoneNumberId,
    { fields: "status" },
    "get_phone_number_status",
  );
  return response.status ?? null;
}

export async function registerPhoneNumber(input: {
  organizationId: string;
  phoneNumberId: string;
  accessToken: string;
  pin: string;
  deps?: EmbeddedSignupDependencies;
}): Promise<void> {
  if (!/^\d{6}$/.test(input.pin)) {
    throw new WhatsAppApiError("A 6-digit WhatsApp registration PIN is required.", {
      code: "INVALID_REGISTRATION_PIN",
      httpStatus: 400,
    });
  }
  const client = tokenClient(input.accessToken, input.deps ?? {}, {
    organizationId: input.organizationId,
    phoneNumberId: input.phoneNumberId,
  });
  await client.postJson(
    `${input.phoneNumberId}/register`,
    { messaging_product: "whatsapp", pin: input.pin },
    "register_phone_number",
  );
}
