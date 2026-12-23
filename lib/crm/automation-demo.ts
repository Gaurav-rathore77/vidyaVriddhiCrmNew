import { getDemoRecords } from "@/lib/crm/demo-data";
import type { CrmCollection, CrmRecord } from "@/lib/crm/config";
import {
  allAutomationRuleIds,
  AUTOMATION_RULES_STORAGE_KEY,
  planAutomations,
  type AutomationAction,
  type AutomationRuleId,
  type CrmSnapshot,
} from "@/lib/crm/automation";

export type AutomationApplyResult = {
  created: number;
  updated: number;
  skipped: number;
};

function storageKey(collection: CrmCollection) {
  return `nexora-crm-demo-${collection}`;
}

function readCollection(collection: CrmCollection): CrmRecord[] {
  const stored = window.localStorage.getItem(storageKey(collection));
  if (stored === null) {
    const initial = getDemoRecords(collection);
    window.localStorage.setItem(storageKey(collection), JSON.stringify(initial));
    return initial;
  }

  const parsed: unknown = JSON.parse(stored);
  if (!Array.isArray(parsed)) throw new Error(`Saved demo ${collection} data is invalid.`);
  return parsed as CrmRecord[];
}

function writeCollection(collection: CrmCollection, records: CrmRecord[]) {
  window.localStorage.setItem(storageKey(collection), JSON.stringify(records));
}

/**
 * Applies the automation plan to the browser-only demo workspace.
 * Every affected collection is written in one pass so a batch never overwrites itself.
 */
export function applyDemoAutomationActions(actions: AutomationAction[]): AutomationApplyResult {
  const result: AutomationApplyResult = { created: 0, updated: 0, skipped: 0 };
  if (actions.length === 0 || typeof window === "undefined") return result;

  const followUps = readCollection("follow-ups");
  const payments = readCollection("payments");
  const leads = readCollection("leads");
  const now = new Date().toISOString();
  let followUpsChanged = false;
  let paymentsChanged = false;
  let leadsChanged = false;

  for (const action of actions) {
    if (action.kind === "mark-overdue") {
      const index = payments.findIndex((payment) => payment.id === action.paymentId);
      if (index === -1) {
        result.skipped += 1;
        continue;
      }
      payments[index] = { ...payments[index], status: "Overdue", updated_at: now };
      paymentsChanged = true;
      result.updated += 1;
      continue;
    }

    if (action.kind === "escalate-follow-up") {
      const index = followUps.findIndex((followUp) => followUp.id === action.followUpId);
      if (index === -1 || followUps[index].priority === "High") {
        result.skipped += 1;
        continue;
      }
      followUps[index] = { ...followUps[index], priority: "High", updated_at: now };
      followUpsChanged = true;
      result.updated += 1;
      continue;
    }

    if (action.kind === "update-lead") {
      const index = leads.findIndex((lead) => lead.id === action.leadId);
      if (index === -1) {
        result.skipped += 1;
        continue;
      }
      if (String(leads[index].priority ?? "") !== action.previousPriority) {
        result.skipped += 1;
        continue;
      }
      leads[index] = {
        ...leads[index],
        lead_score: action.leadScore,
        priority: action.priority,
        updated_at: now,
      };
      leadsChanged = true;
      result.updated += 1;
      continue;
    }

    const title = action.followUp.title.toLowerCase();
    const duplicate = followUps.some((followUp) =>
      ["Open", "Snoozed"].includes(String(followUp.status))
      && String(followUp.title ?? "").trim().toLowerCase() === title
    );
    if (duplicate) {
      result.skipped += 1;
      continue;
    }

    followUps.unshift({
      id: `demo-follow-up-${crypto.randomUUID()}`,
      title: action.followUp.title,
      contact_name: action.followUp.contactName,
      channel: action.followUp.channel,
      due_at: action.followUp.dueAt,
      priority: action.followUp.priority,
      status: "Open",
      notes: action.followUp.notes,
      created_at: now,
      updated_at: now,
    });
    followUpsChanged = true;
    result.created += 1;
  }

  if (followUpsChanged) writeCollection("follow-ups", followUps);
  if (paymentsChanged) writeCollection("payments", payments);
  if (leadsChanged) writeCollection("leads", leads);

  return result;
}

/**
 * Runs the full rule set against the demo workspace after a save.
 * This keeps demo mode automatic even though no API request can fire events.
 */
function readEnabledRuleIds(): AutomationRuleId[] {
  try {
    const stored = window.localStorage.getItem(AUTOMATION_RULES_STORAGE_KEY);
    if (stored === null) return allAutomationRuleIds;
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return allAutomationRuleIds;
    return parsed.filter((value): value is AutomationRuleId =>
      typeof value === "string" && (allAutomationRuleIds as readonly string[]).includes(value)
    );
  } catch {
    return allAutomationRuleIds;
  }
}

export function autoRunDemoAutomations(): AutomationApplyResult | null {
  if (typeof window === "undefined") return null;

  try {
    const snapshot: CrmSnapshot = {
      leads: readCollection("leads"),
      followUps: readCollection("follow-ups"),
      payments: readCollection("payments"),
      applications: readCollection("applications"),
      documents: readCollection("documents"),
      activities: readCollection("activities"),
    };
    const plan = planAutomations(snapshot, readEnabledRuleIds());
    return plan.length > 0 ? applyDemoAutomationActions(plan) : null;
  } catch (error) {
    console.error("Demo automation failed.", error);
    return null;
  }
}
