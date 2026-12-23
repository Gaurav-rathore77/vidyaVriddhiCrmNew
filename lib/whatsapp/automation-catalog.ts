import { z } from "zod";

export const WHATSAPP_AUTOMATION_RULE_KEYS = [
  "welcome_message",
  "business_hours_response",
  "away_message",
  "keyword_response",
  "lead_assignment",
  "follow_up_reminder",
  "lead_creation",
] as const;

export type WhatsAppAutomationRuleKey = (typeof WHATSAPP_AUTOMATION_RULE_KEYS)[number];

export type WhatsAppAutomationRuleDefinition = {
  key: WhatsAppAutomationRuleKey;
  title: string;
  description: string;
  defaultEnabled: boolean;
};

export const WHATSAPP_AUTOMATION_RULES: readonly WhatsAppAutomationRuleDefinition[] = [
  {
    key: "welcome_message",
    title: "Welcome message",
    description: "Sends one greeting when a new WhatsApp conversation is created.",
    defaultEnabled: false,
  },
  {
    key: "business_hours_response",
    title: "Business-hours response",
    description: "Sends one availability reply during configured business hours.",
    defaultEnabled: false,
  },
  {
    key: "away_message",
    title: "Away message",
    description: "Sends one away reply outside business hours.",
    defaultEnabled: false,
  },
  {
    key: "keyword_response",
    title: "Keyword response",
    description: "Replies once per inbound message when a keyword matches.",
    defaultEnabled: false,
  },
  {
    key: "lead_assignment",
    title: "Lead assignment",
    description: "Assigns a new conversation to the least-busy workspace member.",
    defaultEnabled: false,
  },
  {
    key: "follow_up_reminder",
    title: "Follow-up reminder",
    description: "Creates a CRM follow-up task for the assigned executive.",
    defaultEnabled: false,
  },
  {
    key: "lead_creation",
    title: "CRM lead matching",
    description: "Links the WhatsApp contact to an existing lead or creates one if missing.",
    defaultEnabled: false,
  },
];

export type WhatsAppAutomationConfig = {
  replyText?: string;
  keywords?: string[];
  businessHours?: {
    start: string;
    end: string;
    timezone: string;
    days: number[];
  };
  followUp?: {
    dueInHours: number;
    title: string;
    priority: "High" | "Medium" | "Low";
  };
  leadCreation?: {
    createIfMissing: boolean;
  };
};

const configSchema = z.object({
  replyText: z.string().trim().min(1).max(4096).optional(),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  businessHours: z.object({
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    timezone: z.string().trim().min(1).max(64).default("Asia/Kolkata"),
    days: z.array(z.number().int().min(0).max(6)).max(7),
  }).optional(),
  followUp: z.object({
    dueInHours: z.number().int().min(1).max(720),
    title: z.string().trim().min(1).max(240),
    priority: z.enum(["High", "Medium", "Low"]),
  }).optional(),
  leadCreation: z.object({
    createIfMissing: z.boolean(),
  }).optional(),
}).strict();

export const DEFAULT_WHATSAPP_AUTOMATION_CONFIGS: Record<WhatsAppAutomationRuleKey, WhatsAppAutomationConfig> = {
  welcome_message: {
    replyText: "Welcome to Vidyavriddhi! How can we help with your admissions journey?",
  },
  business_hours_response: {
    replyText: "Thanks for reaching out. Our team is available and will reply shortly.",
    businessHours: {
      start: "09:00",
      end: "18:00",
      timezone: "Asia/Kolkata",
      days: [1, 2, 3, 4, 5],
    },
  },
  away_message: {
    replyText: "Thanks for your message. Our team is away right now and will reply during business hours.",
  },
  keyword_response: {
    keywords: ["fees", "fee", "admission", "apply"],
    replyText: "Thanks! A counsellor will help you with that. Which course or country are you interested in?",
  },
  lead_assignment: {},
  follow_up_reminder: {
    followUp: {
      dueInHours: 24,
      title: "WhatsApp follow-up",
      priority: "Medium",
    },
  },
  lead_creation: {
    leadCreation: {
      createIfMissing: true,
    },
  },
};

export function parseAutomationConfig(
  ruleKey: WhatsAppAutomationRuleKey,
  value: unknown,
): WhatsAppAutomationConfig {
  const parsed = configSchema.safeParse(value ?? {});
  if (!parsed.success) {
    throw new Error(`Invalid automation configuration for ${ruleKey}: ${parsed.error.issues[0]?.message ?? "unknown error"}`);
  }
  return {
    ...DEFAULT_WHATSAPP_AUTOMATION_CONFIGS[ruleKey],
    ...parsed.data,
    businessHours: parsed.data.businessHours
      ? { ...DEFAULT_WHATSAPP_AUTOMATION_CONFIGS[ruleKey].businessHours, ...parsed.data.businessHours }
      : DEFAULT_WHATSAPP_AUTOMATION_CONFIGS[ruleKey].businessHours,
    followUp: parsed.data.followUp
      ? { ...DEFAULT_WHATSAPP_AUTOMATION_CONFIGS[ruleKey].followUp, ...parsed.data.followUp }
      : DEFAULT_WHATSAPP_AUTOMATION_CONFIGS[ruleKey].followUp,
    leadCreation: parsed.data.leadCreation
      ?? DEFAULT_WHATSAPP_AUTOMATION_CONFIGS[ruleKey].leadCreation,
  };
}

export function isRuleKey(value: string): value is WhatsAppAutomationRuleKey {
  return (WHATSAPP_AUTOMATION_RULE_KEYS as readonly string[]).includes(value);
}
