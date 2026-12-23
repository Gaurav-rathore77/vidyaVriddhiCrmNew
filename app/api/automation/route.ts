import { z } from "zod";
import { getActiveOrganization } from "@/lib/crm/server-organization";
import { createClient } from "@/lib/supabase/server";

const followUpActionSchema = z.object({
  kind: z.literal("create-follow-up"),
  followUp: z.object({
    title: z.string().trim().min(1).max(240),
    contactName: z.string().trim().min(1).max(160),
    channel: z.enum(["Call", "WhatsApp", "Email", "Meeting", "SMS"]),
    dueAt: z.string().datetime({ offset: true }),
    priority: z.enum(["High", "Medium", "Low"]),
    notes: z.string().max(4000).optional(),
  }),
});

const paymentActionSchema = z.object({
  kind: z.literal("mark-overdue"),
  paymentId: z.string().uuid(),
});

const escalateActionSchema = z.object({
  kind: z.literal("escalate-follow-up"),
  followUpId: z.string().uuid(),
});

const updateLeadActionSchema = z.object({
  kind: z.literal("update-lead"),
  leadId: z.string().uuid(),
  leadScore: z.number().int().min(0).max(100),
  priority: z.enum(["Hot", "Warm", "Cold"]),
  previousPriority: z.string().max(20),
});

const requestSchema = z.object({
  actions: z.array(z.discriminatedUnion("kind", [
    followUpActionSchema,
    paymentActionSchema,
    escalateActionSchema,
    updateLeadActionSchema,
  ])).min(1).max(500),
});

async function getAuthenticatedClient() {
  const supabase = await createClient();
  if (!supabase) {
    return {
      response: Response.json(
        { error: "Supabase is not configured.", code: "SUPABASE_NOT_CONFIGURED" },
        { status: 503 },
      ),
    };
  }

  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return {
      response: Response.json(
        { error: "Sign in to run workspace automations.", code: "UNAUTHENTICATED" },
        { status: 401 },
      ),
    };
  }

  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) {
    return {
      response: Response.json(
        { error: active.error, code: active.code },
        { status: active.status },
      ),
    };
  }

  return { supabase, user, organization: active.organization };
}

export async function POST(request: Request) {
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const validation = requestSchema.safeParse(input);
  if (!validation.success) {
    return Response.json(
      { error: "Please check the automation actions.", details: validation.error.flatten() },
      { status: 400 },
    );
  }

  const auth = await getAuthenticatedClient();
  if ("response" in auth) return auth.response;

  const results = { created: 0, updated: 0, skipped: 0, failed: 0 };
  const organizationId = auth.organization.organizationId;

  for (const action of validation.data.actions) {
    if (action.kind === "mark-overdue") {
      const { data, error } = await auth.supabase
        .from("payments")
        .update({ status: "Overdue" })
        .eq("id", action.paymentId)
        .eq("organization_id", organizationId)
        .in("status", ["Pending", "Partially paid"])
        .select("id");

      if (error) {
        console.error("Automation could not mark a payment overdue.", error);
        results.failed += 1;
      } else if (!data || data.length === 0) {
        results.skipped += 1;
      } else {
        results.updated += 1;
      }
      continue;
    }

    if (action.kind === "escalate-follow-up") {
      const { data, error } = await auth.supabase
        .from("follow_ups")
        .update({ priority: "High" })
        .eq("id", action.followUpId)
        .eq("organization_id", organizationId)
        .eq("status", "Open")
        .neq("priority", "High")
        .select("id");

      if (error) {
        console.error("Automation could not escalate an overdue follow-up.", error);
        results.failed += 1;
      } else if (!data || data.length === 0) {
        results.skipped += 1;
      } else {
        results.updated += 1;
      }
      continue;
    }

    if (action.kind === "update-lead") {
      const changes = { lead_score: action.leadScore, priority: action.priority };
      let { data, error } = await auth.supabase
        .from("leads")
        .update(changes)
        .eq("id", action.leadId)
        .eq("organization_id", organizationId)
        .eq("priority", action.previousPriority)
        .select("id");

      // Keep working on projects that have not applied the lead_score column yet.
      if (error && error.code === "42703") {
        const retry = await auth.supabase
          .from("leads")
          .update({ priority: action.priority })
          .eq("id", action.leadId)
          .eq("organization_id", organizationId)
          .eq("priority", action.previousPriority)
          .select("id");
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        console.error("Automation could not score a lead.", error);
        results.failed += 1;
      } else if (!data || data.length === 0) {
        results.skipped += 1;
      } else {
        results.updated += 1;
      }
      continue;
    }

    const { data: existing, error: lookupError } = await auth.supabase
      .from("follow_ups")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("contact_name", action.followUp.contactName)
      .eq("title", action.followUp.title)
      .in("status", ["Open", "Snoozed"])
      .limit(1);

    if (lookupError) {
      console.error("Automation could not check for an existing follow-up.", lookupError);
      results.failed += 1;
      continue;
    }
    if (existing && existing.length > 0) {
      results.skipped += 1;
      continue;
    }

    const { error } = await auth.supabase
      .from("follow_ups")
      .insert({
        user_id: auth.user.id,
        organization_id: organizationId,
        title: action.followUp.title,
        contact_name: action.followUp.contactName,
        channel: action.followUp.channel,
        due_at: action.followUp.dueAt,
        priority: action.followUp.priority,
        status: "Open",
        notes: action.followUp.notes,
      });

    if (error) {
      console.error("Automation could not create a follow-up.", error);
      results.failed += 1;
    } else {
      results.created += 1;
    }
  }

  return Response.json({ results });
}
