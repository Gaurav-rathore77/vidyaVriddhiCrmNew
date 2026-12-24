import { cookies } from "next/headers";
import { z } from "zod";
import { SupabaseWhatsAppAccountStore } from "@/lib/whatsapp/account-store";
import {
  exchangeEmbeddedSignupCode,
  getPhoneNumberStatus,
  listWabaPhoneNumbers,
  selectVerifiedPhoneNumber,
  subscribeAppToWaba,
} from "@/lib/whatsapp/embedded-signup";
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";
import {
  isAllowedEmbeddedSignupOrigin,
  verifyOnboardingState,
  WHATSAPP_ES_STATE_COOKIE,
} from "@/lib/whatsapp/onboarding-security";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({
  state: z.string().min(20).max(512),
  code: z.string().min(10).max(4096),
  wabaId: z.string().min(1).max(128),
  phoneNumberId: z.string().min(1).max(128),
}).strict();

/**
 * Exchanges the Embedded Signup code server-side, verifies the WABA/phone
 * through Meta, subscribes webhooks, and saves the encrypted business token.
 */
export async function POST(request: Request) {
  if (!isAllowedEmbeddedSignupOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  if (auth.organization.role !== "owner" && auth.organization.role !== "admin") {
    return Response.json(
      { error: "Only workspace owners and admins can connect WhatsApp numbers." },
      { status: 403 },
    );
  }
  const rate = checkRateLimit({
    key: `whatsapp-onboarding:${auth.organization.organizationId}:${auth.user.id}`,
    limit: 10,
    windowMs: 10 * 60_000,
  });
  if (!rate.allowed) return rateLimitResponse(rate);

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const validation = requestSchema.safeParse(input);
  if (!validation.success) {
    return Response.json({ error: "Invalid Embedded Signup response." }, { status: 400 });
  }

  const cookieStore = await cookies();
  const cookieState = cookieStore.get(WHATSAPP_ES_STATE_COOKIE)?.value;
  if (!verifyOnboardingState(validation.data.state, cookieState)) {
    return Response.json(
      { error: "The Embedded Signup state is invalid or expired. Start the connection again." },
      { status: 403 },
    );
  }
  cookieStore.delete(WHATSAPP_ES_STATE_COOKIE);

  const organizationId = auth.organization.organizationId;
  try {
    const token = await exchangeEmbeddedSignupCode(validation.data.code);
    const phoneNumbers = await listWabaPhoneNumbers({
      organizationId,
      wabaId: validation.data.wabaId,
      accessToken: token.accessToken,
    });
    const phone = selectVerifiedPhoneNumber(phoneNumbers, validation.data.phoneNumberId);
    if (!phone.displayPhoneNumber) {
      throw new WhatsAppApiError("Meta did not return a display phone number.", {
        code: "PHONE_NUMBER_METADATA_MISSING",
        httpStatus: 502,
      });
    }

    await subscribeAppToWaba({
      organizationId,
      wabaId: validation.data.wabaId,
      accessToken: token.accessToken,
    });
    const phoneStatus = await getPhoneNumberStatus({
      organizationId,
      phoneNumberId: phone.id,
      accessToken: token.accessToken,
    });
    const connectionStatus = phoneStatus?.toUpperCase() === "CONNECTED" ? "connected" : "pending";
    const expiresAt = token.expiresIn
      ? new Date(Date.now() + token.expiresIn * 1000).toISOString()
      : null;

    const store = new SupabaseWhatsAppAccountStore();
    const saved = await store.connectAccount({
      organizationId,
      businessAccountId: validation.data.wabaId,
      phoneNumberId: phone.id,
      displayPhoneNumber: phone.displayPhoneNumber,
      verifiedName: phone.verifiedName,
      accessToken: token.accessToken,
      expiresAt,
      createdBy: auth.user.id,
      connectionStatus,
    });

    return Response.json({
      data: {
        account: {
          id: saved.id,
          phoneNumberId: phone.id,
          displayPhoneNumber: phone.displayPhoneNumber,
          verifiedName: phone.verifiedName,
          connectionStatus,
        },
        webhookSubscribed: true,
        phoneStatus,
        registrationRequired: connectionStatus !== "connected",
      },
    }, { status: 201 });
  } catch (error) {
    return whatsAppErrorResponse(error);
  }
}
