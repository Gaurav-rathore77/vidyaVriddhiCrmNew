// Server-only inbound WhatsApp automation engine.
import type { SupabaseClient } from "@supabase/supabase-js";
import { mapMessage, type MessageRow } from "@/lib/inbox/server-data";
import { emitConversationUpdated, emitNewMessage } from "@/lib/realtime/whatsapp-emitter";
import { whatsappLogger } from "@/lib/whatsapp/logger";
import { evaluateOutboundPolicy } from "@/lib/whatsapp/messaging-policy";
import { createWhatsAppService } from "@/lib/whatsapp/service";
import {
  DEFAULT_WHATSAPP_AUTOMATION_CONFIGS,
  parseAutomationConfig,
  type WhatsAppAutomationConfig,
  type WhatsAppAutomationRuleKey,
} from "@/lib/whatsapp/automation-catalog";

export type InboundAutomationInput = {
  admin: SupabaseClient;
  organizationId: string;
  accountId: string;
  conversationId: string;
  contactId: string;
  messageId: string;
  messageAt: string;
  messageText: string | null;
  conversationCreated: boolean;
};

type AutomationOutcome = {
  status: "sent" | "skipped" | "failed";
  detail: string;
  messageId?: string;
};

type ConversationRow = {
  id: string;
  organization_id: string;
  whatsapp_account_id: string;
  contact_id: string;
  assigned_user_id: string | null;
  status: string;
  service_window_expires_at: string | null;
  unread_count: number;
};

type ContactRow = {
  id: string;
  wa_id: string;
  phone_number: string;
  name: string | null;
  lead_id: string | null;
  opt_in_status: "unknown" | "opted_in" | "opted_out";
};

function safeCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String(error.code).slice(0, 64);
  }
  return "AUTOMATION_FAILED";
}

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function isWithinBusinessHours(
  hours: WhatsAppAutomationConfig["businessHours"],
  now: Date,
): boolean {
  if (!hours) return false;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: hours.timezone || "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === "weekday")?.value ?? "Sun";
  const dayMap: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  const day = dayMap[weekday] ?? 0;
  if (!hours.days.includes(day)) return false;
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const current = hour * 60 + minute;
  const start = toMinutes(hours.start);
  const end = toMinutes(hours.end);
  return end > start
    ? current >= start && current < end
    : current >= start || current < end;
}

export async function runInboundWhatsAppAutomation(
  input: InboundAutomationInput,
): Promise<void> {
  const { admin, organizationId } = input;

  const { data: ruleRows, error: rulesError } = await admin
    .from("whatsapp_automation_rules")
    .select("rule_key, config")
    .eq("organization_id", organizationId)
    .eq("enabled", true);
  if (rulesError) throw rulesError;

  const rules = new Map<WhatsAppAutomationRuleKey, WhatsAppAutomationConfig>();
  for (const row of (ruleRows ?? []) as { rule_key: WhatsAppAutomationRuleKey; config: unknown }[]) {
    try {
      rules.set(row.rule_key, parseAutomationConfig(row.rule_key, row.config));
    } catch (error) {
      whatsappLogger.warn("whatsapp_automation_invalid_config", {
        organizationId,
        ruleKey: row.rule_key,
        code: safeCode(error),
      });
    }
  }
  if (rules.size === 0) return;

  const { data: conversationData, error: conversationError } = await admin
    .from("whatsapp_conversations")
    .select("id, organization_id, whatsapp_account_id, contact_id, assigned_user_id, status, service_window_expires_at, unread_count")
    .eq("id", input.conversationId)
    .eq("organization_id", organizationId)
    .maybeSingle<ConversationRow>();
  if (conversationError) throw conversationError;
  if (!conversationData) return;
  const conversation = conversationData;

  const { data: contactData, error: contactError } = await admin
    .from("whatsapp_contacts")
    .select("id, wa_id, phone_number, name, lead_id, opt_in_status")
    .eq("id", input.contactId)
    .eq("organization_id", organizationId)
    .maybeSingle<ContactRow>();
  if (contactError) throw contactError;
  if (!contactData) return;
  let contact = contactData;

  let ownerIdCache: string | null | undefined;
  async function ownerId(): Promise<string | null> {
    if (ownerIdCache !== undefined) return ownerIdCache;
    const { data } = await admin
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", organizationId)
      .eq("role", "owner")
      .limit(1)
      .maybeSingle<{ user_id: string }>();
    ownerIdCache = data?.user_id ?? null;
    return ownerIdCache;
  }

  async function claim(ruleKey: WhatsAppAutomationRuleKey, dedupeKey: string): Promise<string | null> {
    const { data, error } = await admin
      .from("whatsapp_automation_logs")
      .insert({
        organization_id: organizationId,
        rule_key: ruleKey,
        conversation_id: conversation.id,
        message_id: input.messageId,
        dedupe_key: dedupeKey,
        status: "processing",
      })
      .select("id")
      .single<{ id: string }>();
    if (error?.code === "23505") return null;
    if (error) throw error;
    return data.id;
  }

  async function finish(
    logId: string,
    outcome: AutomationOutcome,
  ): Promise<void> {
    await admin
      .from("whatsapp_automation_logs")
      .update({
        status: outcome.status,
        detail: outcome.detail.slice(0, 2_000),
        ...(outcome.messageId ? { message_id: outcome.messageId } : {}),
      })
      .eq("id", logId)
      .eq("organization_id", organizationId);
  }

  async function runRule(
    ruleKey: WhatsAppAutomationRuleKey,
    dedupeKey: string,
    callback: (config: WhatsAppAutomationConfig) => Promise<AutomationOutcome>,
  ): Promise<void> {
    const config = rules.get(ruleKey);
    if (!config) return;
    const logId = await claim(ruleKey, dedupeKey);
    if (!logId) return;
    try {
      const outcome = await callback(config);
      await finish(logId, outcome);
    } catch (error) {
      await finish(logId, { status: "failed", detail: safeCode(error) });
      whatsappLogger.warn("whatsapp_automation_rule_failed", {
        organizationId,
        ruleKey,
        conversationId: conversation.id,
        code: safeCode(error),
      });
    }
  }

  // 1. CRM lead matching / creation.
  await runRule("lead_creation", `lead:${contact.id}`, async (config) => {
    if (contact.lead_id) return { status: "skipped", detail: "Contact already has a linked lead." };

    const waId = contact.wa_id;
    const { data: matched } = await admin
      .from("leads")
      .select("id")
      .eq("organization_id", organizationId)
      .or(`phone.eq.${waId},phone.eq.+${waId}`)
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (matched) {
      await admin.from("whatsapp_contacts").update({ lead_id: matched.id }).eq("id", contact.id);
      contact = { ...contact, lead_id: matched.id };
      return { status: "sent", detail: "Matched an existing CRM lead by phone." };
    }

    if (config.leadCreation?.createIfMissing === false) {
      return { status: "skipped", detail: "No matching lead; creation is disabled." };
    }
    const leadOwner = await ownerId();
    if (!leadOwner) return { status: "skipped", detail: "No workspace owner available for the lead." };

    const { data: created, error } = await admin
      .from("leads")
      .insert({
        user_id: leadOwner,
        organization_id: organizationId,
        full_name: contact.name ?? `WhatsApp ${waId}`,
        phone: `+${waId}`,
        source: "Other",
        status: "New",
        priority: "Warm",
      })
      .select("id")
      .single<{ id: string }>();
    if (error) throw error;
    await admin.from("whatsapp_contacts").update({ lead_id: created.id }).eq("id", contact.id);
    contact = { ...contact, lead_id: created.id };
    return { status: "sent", detail: "Created a new CRM lead." };
  });

  // 2. Least-busy assignment.
  await runRule("lead_assignment", `assignment:${conversation.id}`, async () => {
    if (conversation.assigned_user_id) {
      return { status: "skipped", detail: "Conversation is already assigned." };
    }
    const { data: members, error } = await admin
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", organizationId);
    if (error) throw error;
    const memberIds = ((members ?? []) as { user_id: string }[]).map((member) => member.user_id);
    if (memberIds.length === 0) return { status: "skipped", detail: "No workspace members." };

    const loads = await Promise.all(memberIds.map(async (userId) => {
      const { count } = await admin
        .from("whatsapp_conversations")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("assigned_user_id", userId)
        .neq("status", "closed");
      return { userId, count: count ?? 0 };
    }));
    loads.sort((left, right) => left.count - right.count || left.userId.localeCompare(right.userId));
    const chosen = loads[0];
    const { error: updateError } = await admin
      .from("whatsapp_conversations")
      .update({ assigned_user_id: chosen.userId })
      .eq("id", conversation.id)
      .eq("organization_id", organizationId);
    if (updateError) throw updateError;
    conversation.assigned_user_id = chosen.userId;
    return { status: "sent", detail: "Assigned to the least-busy workspace member." };
  });

  // 3. Follow-up reminder in the existing CRM module.
  await runRule("follow_up_reminder", `follow_up:${conversation.id}`, async (config) => {
    const followUp = config.followUp;
    if (!followUp) return { status: "skipped", detail: "No follow-up configuration." };
    const userId = conversation.assigned_user_id ?? await ownerId();
    if (!userId) return { status: "skipped", detail: "No user available for the follow-up." };
    const contactName = contact.name ?? `+${contact.wa_id}`;

    const { data: existing } = await admin
      .from("follow_ups")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("contact_name", contactName)
      .eq("title", followUp.title)
      .in("status", ["Open", "Snoozed"])
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (existing) return { status: "skipped", detail: "An open follow-up already exists." };

    const dueAt = new Date(Date.now() + followUp.dueInHours * 60 * 60 * 1000).toISOString();
    const { error } = await admin.from("follow_ups").insert({
      user_id: userId,
      organization_id: organizationId,
      title: followUp.title,
      contact_name: contactName,
      channel: "WhatsApp",
      due_at: dueAt,
      priority: followUp.priority,
      status: "Open",
      notes: "Created by WhatsApp automation.",
    });
    if (error) throw error;
    return { status: "sent", detail: `Follow-up created for ${dueAt}.` };
  });

  // 4. At most one auto-reply per inbound message.
  const businessHoursSchedule = rules.get("business_hours_response")?.businessHours
    ?? DEFAULT_WHATSAPP_AUTOMATION_CONFIGS.business_hours_response.businessHours;
  const businessHours = rules.has("business_hours_response") || rules.has("away_message")
    ? isWithinBusinessHours(businessHoursSchedule, new Date())
    : false;
  const keywords = rules.get("keyword_response")?.keywords ?? [];
  const keywordMatched = Boolean(
    input.messageText
    && keywords.some((keyword) => input.messageText!.toLowerCase().includes(keyword.toLowerCase())),
  );

  let replyRule: { key: WhatsAppAutomationRuleKey; dedupeKey: string } | null = null;
  if (keywordMatched && rules.has("keyword_response")) {
    replyRule = { key: "keyword_response", dedupeKey: `keyword:${input.messageId}` };
  } else if (!businessHours && rules.has("away_message")) {
    replyRule = { key: "away_message", dedupeKey: `away:${conversation.id}` };
  } else if (businessHours && rules.has("business_hours_response")) {
    replyRule = { key: "business_hours_response", dedupeKey: `business_hours:${conversation.id}` };
  } else if (input.conversationCreated && rules.has("welcome_message")) {
    replyRule = { key: "welcome_message", dedupeKey: `welcome:${conversation.id}` };
  }

  if (!replyRule) return;
  const chosenReplyRule = replyRule;

  await runRule(chosenReplyRule.key, chosenReplyRule.dedupeKey, async (config) => {
    const replyText = config.replyText?.trim();
    if (!replyText) return { status: "skipped", detail: "No reply text configured." };

    const { data: lead } = contact.lead_id
      ? await admin
        .from("leads")
        .select("whatsapp_opt_in")
        .eq("id", contact.lead_id)
        .eq("organization_id", organizationId)
        .maybeSingle<{ whatsapp_opt_in: boolean }>()
      : { data: null };
    const policy = evaluateOutboundPolicy({
      kind: "text",
      now: new Date(),
      serviceWindowExpiresAt: conversation.service_window_expires_at,
      optInStatus: contact.opt_in_status,
      leadOptIn: lead?.whatsapp_opt_in === true,
      templateApproved: false,
    });
    if (!policy.allowed) {
      return { status: "skipped", detail: policy.code };
    }

    const messageAt = new Date().toISOString();
    const { data: queued, error: queueError } = await admin
      .from("whatsapp_messages")
      .insert({
        organization_id: organizationId,
        conversation_id: conversation.id,
        direction: "outbound",
        message_type: "text",
        content: { text: replyText, automation: { rule: chosenReplyRule.key } },
        media_status: "none",
        status: "queued",
        message_timestamp: messageAt,
        sender_user_id: conversation.assigned_user_id,
      })
      .select("id")
      .single<{ id: string }>();
    if (queueError) throw queueError;

    try {
      const service = createWhatsAppService();
      const result = await service.sendTextMessage({
        organizationId,
        accountId: conversation.whatsapp_account_id,
        to: contact.wa_id,
        text: replyText,
      });
      const { data: saved, error: saveError } = await admin
        .from("whatsapp_messages")
        .update({
          whatsapp_message_id: result.messageId,
          status: "sent",
          error_details: null,
        })
        .eq("id", queued.id)
        .eq("organization_id", organizationId)
        .select("id, whatsapp_message_id, direction, message_type, content, media_id, media_storage_path, media_mime_type, media_filename, media_size, media_status, media_error, status, message_timestamp, error_details, sender_user_id, created_at")
        .single<MessageRow>();
      if (saveError || !saved) throw saveError ?? new Error("Auto-reply was not saved.");

      await admin
        .from("whatsapp_conversations")
        .update({
          last_message_at: result.acceptedAt,
          last_message_preview: replyText.slice(0, 300),
          last_message_direction: "outbound",
        })
        .eq("id", conversation.id)
        .eq("organization_id", organizationId);

      emitNewMessage({
        organizationId,
        conversationId: conversation.id,
        message: mapMessage(saved),
      });
      emitConversationUpdated({
        organizationId,
        conversationId: conversation.id,
        lastMessageAt: result.acceptedAt,
        lastMessagePreview: replyText.slice(0, 300),
        lastMessageDirection: "outbound",
      });
      return { status: "sent", detail: `Auto-reply sent by ${chosenReplyRule.key}.`, messageId: saved.id };
    } catch (error) {
      await admin
        .from("whatsapp_messages")
        .update({ status: "failed", error_details: { code: safeCode(error) } })
        .eq("id", queued.id)
        .eq("organization_id", organizationId);
      throw error;
    }
  });
}
