export type OutboundMessageKind = "text" | "media" | "template";

export type OutboundPolicyInput = {
  kind: OutboundMessageKind;
  now: Date;
  serviceWindowExpiresAt: string | null;
  optInStatus: "unknown" | "opted_in" | "opted_out" | null;
  leadOptIn: boolean;
  templateApproved: boolean;
};

export type OutboundPolicyResult =
  | { allowed: true }
  | {
    allowed: false;
    code:
      | "OPTED_OUT"
      | "CUSTOMER_SERVICE_WINDOW_CLOSED"
      | "TEMPLATE_REQUIRED"
      | "TEMPLATE_NOT_APPROVED"
      | "OPT_IN_REQUIRED";
    message: string;
  };

/**
 * WhatsApp policy for outbound messages.
 *
 * - Free-form text/media is allowed only inside the 24-hour service window.
 * - Templates are allowed outside it, but must be approved and have opt-in.
 * - An explicit opt-out always blocks sending.
 */
export function evaluateOutboundPolicy(input: OutboundPolicyInput): OutboundPolicyResult {
  if (input.optInStatus === "opted_out") {
    return {
      allowed: false,
      code: "OPTED_OUT",
      message: "This contact has opted out of WhatsApp messages.",
    };
  }

  if (input.kind === "template") {
    if (!input.templateApproved) {
      return {
        allowed: false,
        code: "TEMPLATE_NOT_APPROVED",
        message: "Only an approved WhatsApp template can be sent.",
      };
    }
    if (input.optInStatus !== "opted_in" && !input.leadOptIn) {
      return {
        allowed: false,
        code: "OPT_IN_REQUIRED",
        message: "Recorded WhatsApp opt-in is required before sending a template.",
      };
    }
    return { allowed: true };
  }

  const windowOpen = input.serviceWindowExpiresAt
    ? new Date(input.serviceWindowExpiresAt).getTime() > input.now.getTime()
    : false;
  if (!windowOpen) {
    return {
      allowed: false,
      code: "TEMPLATE_REQUIRED",
      message: "The 24-hour customer service window is closed. Use an approved template.",
    };
  }

  return { allowed: true };
}

/** The window is 24 hours from the latest inbound message and never shrinks. */
export function nextServiceWindow(
  existingExpiresAt: string | null,
  messageAt: string,
): { lastInboundAt: string; serviceWindowExpiresAt: string } {
  const messageDate = new Date(messageAt);
  if (Number.isNaN(messageDate.getTime())) {
    throw new Error("Invalid inbound message timestamp");
  }
  const candidate = messageDate.getTime() + 24 * 60 * 60 * 1000;
  const existing = existingExpiresAt ? new Date(existingExpiresAt).getTime() : Number.NaN;
  const expiresAt = Number.isFinite(existing) && existing > candidate ? existing : candidate;
  return {
    lastInboundAt: messageDate.toISOString(),
    serviceWindowExpiresAt: new Date(expiresAt).toISOString(),
  };
}
