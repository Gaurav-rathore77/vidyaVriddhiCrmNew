import { cookies } from "next/headers";
import { getWhatsAppConfig } from "@/lib/whatsapp/config";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";
import {
  createOnboardingState,
  isAllowedEmbeddedSignupOrigin,
  onboardingStateCookieOptions,
  WHATSAPP_ES_STATE_COOKIE,
} from "@/lib/whatsapp/onboarding-security";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Issues a short-lived state value and the public Embedded Signup config. */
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

  let config;
  try {
    config = getWhatsAppConfig();
  } catch (error) {
    return whatsAppErrorResponse(error);
  }
  if (!config.embeddedSignupConfigId) {
    return Response.json(
      {
        error: "META_ES_CONFIG_ID is not configured. Create a Facebook Login for Business configuration with the Embedded Signup variation and add its ID to the server environment.",
        code: "EMBEDDED_SIGNUP_NOT_CONFIGURED",
      },
      { status: 503 },
    );
  }

  const state = createOnboardingState();
  const cookieStore = await cookies();
  cookieStore.set(WHATSAPP_ES_STATE_COOKIE, state, onboardingStateCookieOptions());

  return Response.json({
    data: {
      state,
      appId: config.appId,
      configId: config.embeddedSignupConfigId,
      graphApiVersion: config.graphApiVersion,
    },
  });
}
