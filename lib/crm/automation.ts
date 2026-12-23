import type { CrmRecord } from "@/lib/crm/config";
import { escalatedPriority, scoreLead, type LeadPriority } from "@/lib/crm/lead-score";

export type AutomationRuleId =
  | "lead-scoring"
  | "hot-lead-follow-up"
  | "new-lead-first-contact"
  | "overdue-follow-up-escalation"
  | "stale-lead-reengagement"
  | "overdue-payments"
  | "payment-reminder"
  | "document-verification"
  | "application-check-in";

export type AutomationSeverity = "high" | "medium";

export type AutomationRule = {
  id: AutomationRuleId;
  title: string;
  description: string;
  area: "Pipeline" | "Collections" | "Documents" | "Admissions";
  defaultEnabled: boolean;
};

export const automationRules: readonly AutomationRule[] = [
  {
    id: "lead-scoring",
    title: "Lead scoring",
    description: "Scores every lead from source, budget, contact details, and destination, and escalates priority when intent is high.",
    area: "Pipeline",
    defaultEnabled: true,
  },
  {
    id: "hot-lead-follow-up",
    title: "Hot lead callback",
    description: "Creates a same-day call task when a hot lead has no open follow-up.",
    area: "Pipeline",
    defaultEnabled: true,
  },
  {
    id: "new-lead-first-contact",
    title: "24-hour first contact",
    description: "Creates a first-contact task for new enquiries that are still untouched after 24 hours.",
    area: "Pipeline",
    defaultEnabled: true,
  },
  {
    id: "overdue-follow-up-escalation",
    title: "Escalate overdue tasks",
    description: "Raises overdue follow-ups to High priority once they are two days late.",
    area: "Pipeline",
    defaultEnabled: true,
  },
  {
    id: "stale-lead-reengagement",
    title: "Stale lead re-engagement",
    description: "Creates a re-engagement task when an early-stage lead has gone quiet for a week.",
    area: "Pipeline",
    defaultEnabled: true,
  },
  {
    id: "overdue-payments",
    title: "Auto-flag overdue fees",
    description: "Moves pending fees past their due date to Overdue automatically.",
    area: "Collections",
    defaultEnabled: true,
  },
  {
    id: "payment-reminder",
    title: "Fee reminder task",
    description: "Creates a reminder for overdue fees and fees due within the next three days.",
    area: "Collections",
    defaultEnabled: true,
  },
  {
    id: "document-verification",
    title: "Pending document check",
    description: "Creates a verification task for documents left pending for more than two days.",
    area: "Documents",
    defaultEnabled: true,
  },
  {
    id: "application-check-in",
    title: "Stalled application check-in",
    description: "Creates a check-in task when an application has not moved for 14 days.",
    area: "Admissions",
    defaultEnabled: true,
  },
];

export const allAutomationRuleIds = automationRules.map((rule) => rule.id);
export const AUTOMATION_RULES_STORAGE_KEY = "nexora-crm-automation-rules";

export type CrmSnapshot = {
  leads: CrmRecord[];
  followUps: CrmRecord[];
  payments: CrmRecord[];
  applications: CrmRecord[];
  documents: CrmRecord[];
  activities: CrmRecord[];
};

type BaseAutomationAction = {
  key: string;
  ruleId: AutomationRuleId;
  title: string;
  reason: string;
  severity: AutomationSeverity;
};

export type FollowUpAutomationAction = BaseAutomationAction & {
  kind: "create-follow-up";
  followUp: {
    title: string;
    contactName: string;
    channel: "Call" | "WhatsApp" | "Email" | "Meeting" | "SMS";
    dueAt: string;
    priority: "High" | "Medium" | "Low";
    notes: string;
  };
};

export type PaymentStatusAutomationAction = BaseAutomationAction & {
  kind: "mark-overdue";
  paymentId: string;
  studentName: string;
  feeType: string;
  amount: number;
  dueDate: string;
};

export type EscalateFollowUpAutomationAction = BaseAutomationAction & {
  kind: "escalate-follow-up";
  followUpId: string;
  contactName: string;
  dueAt: string;
};

export type UpdateLeadAutomationAction = BaseAutomationAction & {
  kind: "update-lead";
  leadId: string;
  leadName: string;
  leadScore: number;
  priority: LeadPriority;
  previousPriority: string;
};

export type AutomationAction =
  | FollowUpAutomationAction
  | PaymentStatusAutomationAction
  | EscalateFollowUpAutomationAction
  | UpdateLeadAutomationAction;

export type AutomationDigest = {
  dueToday: number;
  overdue: number;
  newLeads: number;
  hotLeads: number;
  feesDue: number;
  pendingDocuments: number;
  stalledApplications: number;
};

const terminalLeadStatuses = new Set(["Admitted", "Payment complete"]);
const earlyLeadStatuses = new Set(["New", "Contacted", "Interested"]);
const terminalApplicationStatuses = new Set(["Admitted", "Rejected"]);
const outstandingPaymentStatuses = new Set(["Pending", "Partially paid", "Overdue"]);

function toText(value: unknown) {
  return String(value ?? "").trim();
}

function toAmount(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function startOfDay(date: Date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function parseDateValue(value: unknown) {
  const parsed = new Date(toText(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function daysAgo(value: unknown, now: Date) {
  const parsed = parseDateValue(value);
  if (!parsed) return null;
  return (startOfDay(now).getTime() - startOfDay(parsed).getTime()) / 86_400_000;
}

function nextDueSlot(now: Date, severity: AutomationSeverity) {
  const endOfDay = new Date(now);
  endOfDay.setHours(17, 0, 0, 0);
  if (severity === "high" && now.getTime() < endOfDay.getTime()) {
    return endOfDay.toISOString();
  }
  const tomorrow = addDays(now, 1);
  tomorrow.setHours(10, 0, 0, 0);
  return tomorrow.toISOString();
}

function isOpenFollowUp(record: CrmRecord) {
  return ["Open", "Snoozed"].includes(toText(record.status));
}

function hasOpenFollowUp(followUps: CrmRecord[], contactName: string, title?: string) {
  const contact = contactName.toLowerCase();
  return followUps.some((record) =>
    isOpenFollowUp(record)
    && toText(record.contact_name).toLowerCase() === contact
    && (!title || toText(record.title).toLowerCase() === title.toLowerCase())
  );
}

function hasOpenFollowUpForTitle(followUps: CrmRecord[], title: string) {
  const expected = title.toLowerCase();
  return followUps.some((record) => isOpenFollowUp(record) && toText(record.title).toLowerCase() === expected);
}

/**
 * Stops a recurring reminder from being recreated immediately after a
 * counsellor completes it while the underlying record is still unchanged.
 */
function hasRecentFollowUp(followUps: CrmRecord[], title: string, days: number, now: Date) {
  const expected = title.toLowerCase();
  const cutoff = now.getTime() - days * 86_400_000;
  return followUps.some((record) => {
    if (toText(record.title).toLowerCase() !== expected) return false;
    const stamp = parseDateValue(record.updated_at ?? record.created_at ?? record.due_at);
    return stamp !== null && stamp.getTime() >= cutoff;
  });
}

function nearDueDate(value: unknown, now: Date, days: number) {
  const due = toText(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  return due <= localDateKey(addDays(now, days));
}

function pastDueDate(value: unknown, now: Date) {
  const due = toText(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  return due < localDateKey(now);
}

/**
 * Builds a review-only plan of the actions the automation rules would take.
 * Nothing is written until the plan is applied (see app/api/automation/route.ts).
 */
export function planAutomations(
  snapshot: CrmSnapshot,
  enabledRuleIds: readonly AutomationRuleId[],
  now: Date = new Date(),
): AutomationAction[] {
  const enabled = new Set(enabledRuleIds);
  const actions: AutomationAction[] = [];
  const leadAlreadyPlanned = new Set<string>();
  const effectivePriorities = new Map<string, LeadPriority>();

  if (enabled.has("lead-scoring")) {
    for (const lead of snapshot.leads) {
      const status = toText(lead.status);
      if (!status || terminalLeadStatuses.has(status)) continue;

      const result = scoreLead({
        source: lead.source,
        budget: lead.budget,
        email: lead.email,
        preferred_destination: lead.preferred_destination,
        next_follow_up_date: lead.next_follow_up_date,
      });
      const priority = escalatedPriority(lead.priority, result.suggestedPriority);
      const previousPriority = toText(lead.priority);
      const scoreChanged = Number(lead.lead_score) !== result.score;
      const priorityChanged = priority !== previousPriority;
      effectivePriorities.set(String(lead.id), priority);
      if (!scoreChanged && !priorityChanged) continue;

      actions.push({
        key: `lead-scoring:${String(lead.id)}`,
        ruleId: "lead-scoring",
        kind: "update-lead",
        title: `Score ${toText(lead.full_name) || "lead"} · ${result.score}/100`,
        reason: priorityChanged
          ? `Intent signals suggest ${result.suggestedPriority} priority; escalated from ${previousPriority || "unset"} to ${priority}.`
          : `Intent signals suggest ${result.suggestedPriority} priority (${result.score}/100).`,
        severity: priority === "Hot" ? "high" : "medium",
        leadId: String(lead.id),
        leadName: toText(lead.full_name),
        leadScore: result.score,
        priority,
        previousPriority,
      });
    }
  }

  if (enabled.has("hot-lead-follow-up") || enabled.has("new-lead-first-contact")) {
    for (const lead of snapshot.leads) {
      const name = toText(lead.full_name);
      const status = toText(lead.status);
      if (!name || terminalLeadStatuses.has(status)) continue;
      if (hasOpenFollowUp(snapshot.followUps, name)) continue;

      const isHot = (effectivePriorities.get(String(lead.id)) ?? toText(lead.priority)) === "Hot";
      const hotDue = toText(lead.next_follow_up_date).slice(0, 10);
      const hotNeedsCall = isHot && (!hotDue || hotDue <= localDateKey(now));
      const ageInDays = daysAgo(lead.created_at, now);
      const newNeedsCall = status === "New" && ageInDays !== null && ageInDays >= 1;

      if (enabled.has("hot-lead-follow-up") && hotNeedsCall && !leadAlreadyPlanned.has(String(lead.id))) {
        const title = `Call hot lead · ${name}`;
        leadAlreadyPlanned.add(String(lead.id));
        if (!hasRecentFollowUp(snapshot.followUps, title, 2, now)) {
          actions.push({
            key: `hot-lead-follow-up:${String(lead.id)}`,
            ruleId: "hot-lead-follow-up",
            kind: "create-follow-up",
            title,
            reason: `${name} is a hot lead at stage "${status}" with no open follow-up.`,
            severity: "high",
            followUp: {
              title,
              contactName: name,
              channel: "Call",
              dueAt: nextDueSlot(now, "high"),
              priority: "High",
              notes: `Automation: hot lead callback. Stage: ${status}. Source: ${toText(lead.source) || "unknown"}.`,
            },
          });
        }
      }

      if (enabled.has("new-lead-first-contact") && newNeedsCall && !leadAlreadyPlanned.has(String(lead.id))) {
        const title = `First contact · ${name}`;
        leadAlreadyPlanned.add(String(lead.id));
        if (!hasRecentFollowUp(snapshot.followUps, title, 2, now)) {
          actions.push({
            key: `new-lead-first-contact:${String(lead.id)}`,
            ruleId: "new-lead-first-contact",
            kind: "create-follow-up",
            title,
            reason: `${name} is still at stage "New" after ${Math.floor(ageInDays ?? 0)} day(s) without contact.`,
            severity: "medium",
            followUp: {
              title,
              contactName: name,
              channel: "Call",
              dueAt: nextDueSlot(now, "medium"),
              priority: "Medium",
              notes: `Automation: 24-hour first contact. Lead source: ${toText(lead.source) || "unknown"}.`,
            },
          });
        }
      }
    }
  }

  if (enabled.has("overdue-follow-up-escalation")) {
    for (const followUp of snapshot.followUps) {
      if (toText(followUp.status) !== "Open") continue;
      if (toText(followUp.priority) === "High") continue;
      const dueAt = parseDateValue(followUp.due_at);
      if (!dueAt || dueAt.getTime() >= now.getTime()) continue;
      const daysLate = Math.max(1, Math.floor((startOfDay(now).getTime() - startOfDay(dueAt).getTime()) / 86_400_000));
      if (daysLate < 2) continue;

      const contact = toText(followUp.contact_name) || "contact";
      actions.push({
        key: `overdue-follow-up-escalation:${String(followUp.id)}`,
        ruleId: "overdue-follow-up-escalation",
        kind: "escalate-follow-up",
        title: `Escalate overdue task · ${contact}`,
        reason: `"${toText(followUp.title) || "Follow-up"}" is ${daysLate} day(s) overdue and still not High priority.`,
        severity: "high",
        followUpId: String(followUp.id),
        contactName: contact,
        dueAt: toText(followUp.due_at),
      });
    }
  }

  if (enabled.has("stale-lead-reengagement")) {
    for (const lead of snapshot.leads) {
      const name = toText(lead.full_name);
      const status = toText(lead.status);
      if (!name || !earlyLeadStatuses.has(status)) continue;
      if (leadAlreadyPlanned.has(String(lead.id))) continue;
      if (hasOpenFollowUp(snapshot.followUps, name)) continue;

      let quietDays = daysAgo(lead.updated_at ?? lead.created_at, now);
      for (const activity of snapshot.activities) {
        if (toText(activity.student_name).toLowerCase() !== name.toLowerCase()) continue;
        const activityAge = daysAgo(activity.created_at, now);
        if (activityAge !== null && (quietDays === null || activityAge < quietDays)) quietDays = activityAge;
      }
      if (quietDays === null || quietDays < 7) continue;

      const title = `Re-engagement · ${name}`;
      if (hasOpenFollowUpForTitle(snapshot.followUps, title)) continue;
      if (hasRecentFollowUp(snapshot.followUps, title, 7, now)) continue;

      const severity: AutomationSeverity = quietDays >= 21 ? "high" : "medium";
      leadAlreadyPlanned.add(String(lead.id));
      actions.push({
        key: `stale-lead-reengagement:${String(lead.id)}`,
        ruleId: "stale-lead-reengagement",
        kind: "create-follow-up",
        title,
        reason: `${name} has been quiet for ${Math.floor(quietDays)} day(s) at stage "${status}" with no open follow-up.`,
        severity,
        followUp: {
          title,
          contactName: name,
          channel: "WhatsApp",
          dueAt: nextDueSlot(now, severity),
          priority: severity === "high" ? "High" : "Medium",
          notes: `Automation: stale lead re-engagement. Stage: ${status}. Source: ${toText(lead.source) || "unknown"}.`,
        },
      });
    }
  }

  if (enabled.has("overdue-payments")) {
    for (const payment of snapshot.payments) {
      const status = toText(payment.status);
      if (!outstandingPaymentStatuses.has(status) || !pastDueDate(payment.due_date, now)) continue;
      const student = toText(payment.student_name);
      actions.push({
        key: `overdue-payments:${String(payment.id)}`,
        ruleId: "overdue-payments",
        kind: "mark-overdue",
        title: `Mark ${student || "student"} fee overdue`,
        reason: `${toText(payment.fee_type) || "Fee"} of ₹${toAmount(payment.amount).toLocaleString("en-IN")} was due on ${toText(payment.due_date)}.`,
        severity: "high",
        paymentId: String(payment.id),
        studentName: student,
        feeType: toText(payment.fee_type),
        amount: toAmount(payment.amount),
        dueDate: toText(payment.due_date),
      });
    }
  }

  if (enabled.has("payment-reminder")) {
    for (const payment of snapshot.payments) {
      const status = toText(payment.status);
      if (!["Pending", "Partially paid", "Overdue"].includes(status)) continue;
      if (!nearDueDate(payment.due_date, now, 3)) continue;

      const student = toText(payment.student_name);
      const feeType = toText(payment.fee_type) || "Fee";
      const title = `Payment reminder · ${student} · ${feeType} · ${toText(payment.due_date)}`;
      if (!student || hasOpenFollowUpForTitle(snapshot.followUps, title)) continue;
      if (hasRecentFollowUp(snapshot.followUps, title, 2, now)) continue;

      actions.push({
        key: `payment-reminder:${String(payment.id)}`,
        ruleId: "payment-reminder",
        kind: "create-follow-up",
        title,
        reason: `${student}'s ${feeType.toLowerCase()} of ₹${toAmount(payment.amount).toLocaleString("en-IN")} is due on ${toText(payment.due_date)}.`,
        severity: status === "Overdue" ? "high" : "medium",
        followUp: {
          title,
          contactName: student,
          channel: "Call",
          dueAt: nextDueSlot(now, status === "Overdue" ? "high" : "medium"),
          priority: status === "Overdue" ? "High" : "Medium",
          notes: `Automation: fee reminder. Amount: ₹${toAmount(payment.amount).toLocaleString("en-IN")}. Due: ${toText(payment.due_date)}. Status: ${status}.`,
        },
      });
    }
  }

  if (enabled.has("document-verification")) {
    for (const document of snapshot.documents) {
      if (toText(document.verification_status) !== "Pending") continue;
      const ageInDays = daysAgo(document.created_at, now);
      if (ageInDays === null || ageInDays < 2) continue;

      const student = toText(document.student_name);
      const documentType = toText(document.document_type) || "Document";
      const title = `Verify document · ${student} · ${documentType}`;
      if (!student || hasOpenFollowUpForTitle(snapshot.followUps, title)) continue;
      if (hasRecentFollowUp(snapshot.followUps, title, 2, now)) continue;

      actions.push({
        key: `document-verification:${String(document.id)}`,
        ruleId: "document-verification",
        kind: "create-follow-up",
        title,
        reason: `${student}'s ${documentType.toLowerCase()} has been pending verification for ${Math.floor(ageInDays)} day(s).`,
        severity: "medium",
        followUp: {
          title,
          contactName: student,
          channel: "WhatsApp",
          dueAt: nextDueSlot(now, "medium"),
          priority: "Medium",
          notes: `Automation: document verification. File: ${toText(document.file_name) || "not uploaded"}.`,
        },
      });
    }
  }

  if (enabled.has("application-check-in")) {
    for (const application of snapshot.applications) {
      const status = toText(application.status);
      if (terminalApplicationStatuses.has(status)) continue;
      const ageInDays = daysAgo(application.last_updated, now);
      if (ageInDays === null || ageInDays < 14) continue;

      const student = toText(application.student_name);
      const title = `Application check-in · ${student}`;
      if (!student || hasOpenFollowUpForTitle(snapshot.followUps, title)) continue;
      if (hasRecentFollowUp(snapshot.followUps, title, 7, now)) continue;

      actions.push({
        key: `application-check-in:${String(application.id)}`,
        ruleId: "application-check-in",
        kind: "create-follow-up",
        title,
        reason: `${student}'s application at "${status}" has not moved for ${Math.floor(ageInDays)} day(s).`,
        severity: "medium",
        followUp: {
          title,
          contactName: student,
          channel: "Call",
          dueAt: nextDueSlot(now, "medium"),
          priority: "Medium",
          notes: `Automation: stalled application. College: ${toText(application.college_name) || "unknown"}. Stage: ${status}.`,
        },
      });
    }
  }

  return actions.sort((left, right) => {
    if (left.severity !== right.severity) return left.severity === "high" ? -1 : 1;
    return left.title.localeCompare(right.title);
  });
}

/** Counts the live numbers a counsellor should see at the top of the automation center. */
export function buildAutomationDigest(snapshot: CrmSnapshot, now: Date = new Date()): AutomationDigest {
  const todayKey = localDateKey(now);
  const digest: AutomationDigest = {
    dueToday: 0,
    overdue: 0,
    newLeads: 0,
    hotLeads: 0,
    feesDue: 0,
    pendingDocuments: 0,
    stalledApplications: 0,
  };

  for (const followUp of snapshot.followUps) {
    if (!isOpenFollowUp(followUp)) continue;
    const dueAt = parseDateValue(followUp.due_at);
    if (!dueAt) continue;
    if (dueAt.getTime() < now.getTime()) digest.overdue += 1;
    if (localDateKey(dueAt) === todayKey) digest.dueToday += 1;
  }

  for (const lead of snapshot.leads) {
    if (toText(lead.status) === "New") digest.newLeads += 1;
    if (toText(lead.priority) === "Hot" && !terminalLeadStatuses.has(toText(lead.status))) digest.hotLeads += 1;
  }

  for (const payment of snapshot.payments) {
    if (!outstandingPaymentStatuses.has(toText(payment.status))) continue;
    if (nearDueDate(payment.due_date, now, 7)) digest.feesDue += 1;
  }

  for (const document of snapshot.documents) {
    if (toText(document.verification_status) === "Pending") digest.pendingDocuments += 1;
  }

  for (const application of snapshot.applications) {
    if (terminalApplicationStatuses.has(toText(application.status))) continue;
    const ageInDays = daysAgo(application.last_updated, now);
    if (ageInDays !== null && ageInDays >= 14) digest.stalledApplications += 1;
  }

  return digest;
}
