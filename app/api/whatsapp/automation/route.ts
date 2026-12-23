import { z } from "zod";
import {
  DEFAULT_WHATSAPP_AUTOMATION_CONFIGS,
  parseAutomationConfig,
  WHATSAPP_AUTOMATION_RULES,
  WHATSAPP_AUTOMATION_RULE_KEYS,
} from "@/lib/whatsapp/automation-catalog";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RuleRow = {
  rule_key: (typeof WHATSAPP_AUTOMATION_RULE_KEYS)[number];
  enabled: boolean;
  config: unknown;
  updated_at: string;
};

const updateSchema = z.object({
  rules: z.array(z.object({
    ruleKey: z.enum(WHATSAPP_AUTOMATION_RULE_KEYS),
    enabled: z.boolean(),
    config: z.record(z.string(), z.unknown()).default({}),
  })).min(1).max(20),
}).strict();

export async function GET() {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const organizationId = auth.organization.organizationId;

  const { data: rows, error } = await auth.supabase
    .from("whatsapp_automation_rules")
    .select("rule_key, enabled, config, updated_at")
    .eq("organization_id", organizationId);
  if (error) {
    console.error("Failed to load WhatsApp automation rules.", error);
    return Response.json({ error: "Could not load WhatsApp automation rules." }, { status: 500 });
  }
  const configured = new Map(((rows ?? []) as RuleRow[]).map((row) => [row.rule_key, row]));

  const rules = WHATSAPP_AUTOMATION_RULES.map((definition) => {
    const row = configured.get(definition.key);
    let config = DEFAULT_WHATSAPP_AUTOMATION_CONFIGS[definition.key];
    if (row) {
      try {
        config = parseAutomationConfig(definition.key, row.config);
      } catch {
        // Keep defaults for an invalid stored configuration.
      }
    }
    return {
      ...definition,
      enabled: row?.enabled ?? definition.defaultEnabled,
      config,
      updatedAt: row?.updated_at ?? null,
    };
  });

  const { data: logs, error: logsError } = await auth.supabase
    .from("whatsapp_automation_logs")
    .select("id, rule_key, conversation_id, message_id, status, detail, created_at")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(25);
  if (logsError) {
    console.error("Failed to load WhatsApp automation logs.", logsError);
  }

  return Response.json({
    data: { rules, logs: logs ?? [] },
    canManage: auth.organization.role === "owner" || auth.organization.role === "admin",
  });
}

export async function PATCH(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  if (auth.organization.role !== "owner" && auth.organization.role !== "admin") {
    return Response.json({ error: "Only workspace owners and admins can change automation rules." }, { status: 403 });
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const validation = updateSchema.safeParse(input);
  if (!validation.success) {
    return Response.json(
      { error: "Please check the automation rules.", details: validation.error.flatten() },
      { status: 400 },
    );
  }

  const rows: Record<string, unknown>[] = [];
  for (const rule of validation.data.rules) {
    try {
      rows.push({
        organization_id: auth.organization.organizationId,
        rule_key: rule.ruleKey,
        enabled: rule.enabled,
        config: parseAutomationConfig(rule.ruleKey, rule.config),
        updated_by: auth.user.id,
      });
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "Invalid automation configuration." },
        { status: 400 },
      );
    }
  }

  const { data, error } = await auth.supabase
    .from("whatsapp_automation_rules")
    .upsert(rows, { onConflict: "organization_id,rule_key" })
    .select("rule_key, enabled, config, updated_at");
  if (error) {
    console.error("Failed to save WhatsApp automation rules.", error);
    return Response.json({ error: "Could not save WhatsApp automation rules." }, { status: 500 });
  }

  return Response.json({ data });
}
