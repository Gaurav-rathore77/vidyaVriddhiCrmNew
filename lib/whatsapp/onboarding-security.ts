import { randomBytes } from "node:crypto";
import { timingSafeEqualText } from "@/lib/whatsapp/crypto";

export const WHATSAPP_ES_STATE_COOKIE = "whatsapp_es_state";

export function createOnboardingState(): string {
  return randomBytes(32).toString("base64url");
}

export function verifyOnboardingState(
  received: string,
  cookieValue: string | undefined,
): boolean {
  return Boolean(received && cookieValue && timingSafeEqualText(received, cookieValue));
}

/** Rejects cross-site form posts and mismatched Origin headers. */
export function isAllowedEmbeddedSignupOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  const allowed = new Set<string>([new URL(request.url).origin]);
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      allowed.add(new URL(configured).origin);
    } catch {
      // Ignore a malformed optional value; the request origin still applies.
    }
  }
  if (!allowed.has(origin)) return false;

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site") {
    return false;
  }
  return true;
}

export function onboardingStateCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/api/whatsapp/onboarding",
    maxAge: 10 * 60,
  };
}
