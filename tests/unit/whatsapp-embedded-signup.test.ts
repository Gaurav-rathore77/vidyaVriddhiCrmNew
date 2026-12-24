import assert from "node:assert/strict";
import { test } from "node:test";
import type { WhatsAppConfig } from "@/lib/whatsapp/config";
import {
  exchangeEmbeddedSignupCode,
  listWabaPhoneNumbers,
  registerPhoneNumber,
  selectVerifiedPhoneNumber,
  subscribeAppToWaba,
} from "@/lib/whatsapp/embedded-signup";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import {
  createOnboardingState,
  isAllowedEmbeddedSignupOrigin,
  verifyOnboardingState,
} from "@/lib/whatsapp/onboarding-security";

const config: WhatsAppConfig = {
  appId: "meta-app-id",
  appSecret: "meta-app-secret",
  graphApiVersion: "v23.0",
  graphApiBaseUrl: "https://graph.example.test",
  webhookVerifyToken: "verify-token",
  webhookUrl: "https://crm.example.test/api/webhooks/whatsapp",
  embeddedSignupConfigId: "embedded-config-id",
  credentialEncryptionKey: Buffer.alloc(32, 3),
  credentialKeyVersion: 1,
  requestTimeoutMs: 1_000,
  maxRetries: 1,
};

const silentLogger = { info() {}, warn() {}, error() {} };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const requestInit = init ?? {};
    calls.push({ url, init: requestInit });
    return handler(url, requestInit);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

test("Embedded Signup state is random, single-use-compatible and compared exactly", () => {
  const state = createOnboardingState();
  assert.ok(state.length >= 40);
  assert.equal(verifyOnboardingState(state, state), true);
  assert.equal(verifyOnboardingState(state, `${state}x`), false);
  assert.equal(verifyOnboardingState("", state), false);
  assert.equal(verifyOnboardingState(state, undefined), false);
});

test("onboarding requests require a same-origin browser Origin", () => {
  const makeRequest = (origin?: string, site?: string) => {
    const headers = new Headers();
    if (origin) headers.set("origin", origin);
    if (site) headers.set("sec-fetch-site", site);
    return new Request("https://crm.example.test/api/whatsapp/onboarding/start", {
      method: "POST",
      headers,
    });
  };
  assert.equal(isAllowedEmbeddedSignupOrigin(makeRequest("https://crm.example.test", "same-origin")), true);
  assert.equal(isAllowedEmbeddedSignupOrigin(makeRequest("https://evil.example.test", "cross-site")), false);
  assert.equal(isAllowedEmbeddedSignupOrigin(makeRequest(undefined)), false);
});

test("the signup code is exchanged server-side with app credentials", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({
    access_token: "business-token",
    token_type: "bearer",
    expires_in: 3600,
  }));
  const result = await exchangeEmbeddedSignupCode("authorization-code", {
    config,
    fetchImpl,
    logger: silentLogger,
  });
  assert.equal(result.accessToken, "business-token");
  assert.equal(result.expiresIn, 3600);

  const url = new URL(calls[0].url);
  assert.equal(url.pathname, "/v23.0/oauth/access_token");
  assert.equal(url.searchParams.get("client_id"), config.appId);
  assert.equal(url.searchParams.get("client_secret"), config.appSecret);
  assert.equal(url.searchParams.get("code"), "authorization-code");
  assert.equal(calls[0].init.headers && (calls[0].init.headers as Record<string, string>).Authorization, undefined);
});

test("a rejected code exchange becomes a safe structured error", async () => {
  const { fetchImpl } = makeFetch(() => jsonResponse({
    error: { message: "Invalid code", type: "OAuthException", code: 100, fbtrace_id: "trace-1" },
  }, 400));
  await assert.rejects(
    () => exchangeEmbeddedSignupCode("bad-code", { config, fetchImpl, logger: silentLogger }),
    (error: unknown) => error instanceof WhatsAppApiError
      && error.metaCode === 100
      && error.fbtraceId === "trace-1",
  );
});

test("WABA phone numbers are fetched with the business token", async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse({
    data: [{
      id: "phone-1",
      display_phone_number: "+91 98765 43210",
      verified_name: "Test Business",
      quality_rating: "GREEN",
      status: "CONNECTED",
      code_verification_status: "VERIFIED",
    }],
  }));
  const phones = await listWabaPhoneNumbers({
    organizationId: "org-1",
    wabaId: "waba-1",
    accessToken: "business-token",
    deps: { config, fetchImpl, logger: silentLogger },
  });
  assert.equal(phones.length, 1);
  assert.equal(phones[0].id, "phone-1");
  assert.equal(phones[0].status, "CONNECTED");

  const url = new URL(calls[0].url);
  assert.equal(url.pathname, "/v23.0/waba-1/phone_numbers");
  assert.equal(
    url.searchParams.get("fields"),
    "id,display_phone_number,verified_name,quality_rating,status,code_verification_status",
  );
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, "Bearer business-token");
});

test("the selected phone must be present in Meta's WABA phone list", () => {
  const phones = [{
    id: "phone-1",
    displayPhoneNumber: "+91 98765 43210",
    verifiedName: "Test Business",
    qualityRating: "GREEN",
    status: "CONNECTED",
    codeVerificationStatus: "VERIFIED",
  }];
  assert.equal(selectVerifiedPhoneNumber(phones, "phone-1").id, "phone-1");
  assert.throws(
    () => selectVerifiedPhoneNumber(phones, "phone-from-another-tenant"),
    /did not confirm/,
  );
  assert.throws(() => selectVerifiedPhoneNumber([], null), /no phone numbers/i);
});

test("the app is subscribed to the verified WABA and the phone can be registered", async () => {
  const subscribe = makeFetch(() => jsonResponse({ success: true }));
  await subscribeAppToWaba({
    organizationId: "org-1",
    wabaId: "waba-1",
    accessToken: "business-token",
    deps: { config, fetchImpl: subscribe.fetchImpl, logger: silentLogger },
  });
  assert.equal(new URL(subscribe.calls[0].url).pathname, "/v23.0/waba-1/subscribed_apps");
  assert.equal(subscribe.calls[0].init.method, "POST");

  const register = makeFetch(() => jsonResponse({ success: true }));
  await registerPhoneNumber({
    organizationId: "org-1",
    phoneNumberId: "phone-1",
    accessToken: "business-token",
    pin: "123456",
    deps: { config, fetchImpl: register.fetchImpl, logger: silentLogger },
  });
  assert.equal(new URL(register.calls[0].url).pathname, "/v23.0/phone-1/register");
  assert.deepEqual(JSON.parse(String(register.calls[0].init.body)), {
    messaging_product: "whatsapp",
    pin: "123456",
  });

  await assert.rejects(
    () => registerPhoneNumber({
      organizationId: "org-1",
      phoneNumberId: "phone-1",
      accessToken: "business-token",
      pin: "12",
      deps: { config, fetchImpl: register.fetchImpl, logger: silentLogger },
    }),
    /6-digit/,
  );
});
