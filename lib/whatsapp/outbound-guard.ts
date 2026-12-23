import type { SupabaseClient } from "@supabase/supabase-js";
import { evaluateOutboundPolicy, type OutboundMessageKind } from "@/lib/whatsapp/messaging-policy";

export type OutboundConversationContext = {
  conversation: {
    id: string;
    organization_id: string;
    whatsapp_account_id: string;
    contact_id: string;
    service_window_expires_at: string | null;
  };
  contact: {
    id: string;
    wa_id: string;
    opt_in_status: "unknown" | "opted_in" | "opted_out";
    lead_id: string | null;
  };
  leadOptIn: boolean;
};

export async function loadOutboundConversationContext(
  supabase: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<{ ok: true; value: OutboundConversationContext } | { ok: false; response: Response }> {
  const { data: conversation, error } = await supabase
    .from("whatsapp_conversations")
    .select("id, organization_id, whatsapp_account_id, contact_id, service_window_expires_at")
    .eq("id", conversationId)
    .eq("organization_id", organizationId)
    .maybeSingle<OutboundConversationContext["conversation"]>();
  if (error) {
    console.error("Failed to load the WhatsApp conversation.", error);
    return { ok: false, response: Response.json({ error: "Could not load the WhatsApp conversation." }, { status: 500 }) };
  }
  if (!conversation) {
    return { ok: false, response: Response.json({ error: "WhatsApp conversation not found." }, { status: 404 }) };
  }

  const { data: contact, error: contactError } = await supabase
    .from("whatsapp_contacts")
    .select("id, wa_id, opt_in_status, lead_id")
    .eq("id", conversation.contact_id)
    .eq("organization_id", organizationId)
    .maybeSingle<OutboundConversationContext["contact"]>();
  if (contactError) {
    console.error("Failed to load the WhatsApp contact.", contactError);
    return { ok: false, response: Response.json({ error: "Could not load the WhatsApp contact." }, { status: 500 }) };
  }
  if (!contact?.wa_id) {
    return { ok: false, response: Response.json({ error: "The WhatsApp contact has no valid phone number." }, { status: 409 }) };
  }

  let leadOptIn = false;
  if (contact.lead_id) {
    const { data: lead } = await supabase
      .from("leads")
      .select("whatsapp_opt_in")
      .eq("id", contact.lead_id)
      .eq("organization_id", organizationId)
      .maybeSingle<{ whatsapp_opt_in: boolean }>();
    leadOptIn = lead?.whatsapp_opt_in === true;
  }

  return {
    ok: true,
    value: {
      conversation,
      contact: { ...contact, opt_in_status: contact.opt_in_status ?? "unknown" },
      leadOptIn,
    },
  };
}

export function enforceOutboundPolicy(input: {
  kind: OutboundMessageKind;
  context: OutboundConversationContext;
  templateApproved?: boolean;
}): Response | null {
  const policy = evaluateOutboundPolicy({
    kind: input.kind,
    now: new Date(),
    serviceWindowExpiresAt: input.context.conversation.service_window_expires_at,
    optInStatus: input.context.contact.opt_in_status,
    leadOptIn: input.context.leadOptIn,
    templateApproved: input.templateApproved ?? false,
  });
  if (policy.allowed) return null;

  const status = policy.code === "OPTED_OUT" || policy.code === "OPT_IN_REQUIRED"
    ? 403
    : policy.code === "TEMPLATE_REQUIRED"
      ? 409
      : 400;
  return Response.json({ error: policy.message, code: policy.code }, { status });
}
