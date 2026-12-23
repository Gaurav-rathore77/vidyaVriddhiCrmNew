import type { SupabaseClient } from "@supabase/supabase-js";
import { escalatedPriority, scoreLead, type LeadPriority } from "@/lib/crm/lead-score";

type RecordAutomationInput = {
  supabase: SupabaseClient;
  userId: string;
  organizationId: string;
  collection: string;
  record: Record<string, unknown>;
  previous?: Record<string, unknown> | null;
};

const terminalLeadStatuses = new Set(["Admitted", "Payment complete"]);
const dripStopStatuses = new Set(["Interested", "Documents", "Applied", "Offer letter", "Admitted", "Payment complete"]);
const outstandingPaymentStatuses = new Set(["Pending", "Partially paid", "Overdue"]);
const outreachActivityTypes = new Set(["Call", "WhatsApp", "Email", "Meeting"]);

const requiredDocumentTypes = [
  "NEET scorecard",
  "10th marksheet",
  "12th marksheet",
  "Aadhaar",
  "Passport",
  "Photo",
  "Signature",
];

const leadStageOrder = [
  "New",
  "Contacted",
  "Interested",
  "Documents",
  "Applied",
  "Offer letter",
  "Admitted",
  "Payment complete",
];

const applicationStageToLead: Record<string, string> = {
  "Document verification": "Documents",
  "University application": "Applied",
  "Offer letter": "Offer letter",
  Visa: "Offer letter",
  Admitted: "Admitted",
};

const dripSteps = [
  { step: 2, channel: "WhatsApp", delayDays: 1, label: "WhatsApp check-in" },
  { step: 3, channel: "Email", delayDays: 3, label: "Email course options" },
  { step: 4, channel: "Call", delayDays: 7, label: "Final follow-up call" },
] as const;

type LeadScoreOutcome = {
  priority: LeadPriority;
  message: string | null;
};

function text(value: unknown) {
  return String(value ?? "").trim();
}

function emptyish(value: unknown) {
  const normalized = text(value);
  return !normalized || normalized === "—" || normalized === "-";
}

function parseDate(value: unknown, hour = 10) {
  const raw = text(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(`${raw}T${String(hour).padStart(2, "0")}:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function nextSlot(urgent: boolean) {
  const date = new Date();
  const endOfDay = new Date(date);
  endOfDay.setHours(17, 0, 0, 0);
  if (urgent && date.getTime() < endOfDay.getTime()) return endOfDay;
  date.setDate(date.getDate() + 1);
  date.setHours(10, 0, 0, 0);
  return date;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  next.setHours(10, 0, 0, 0);
  return next;
}

function joinMessages(messages: Array<string | null>) {
  const unique = [...new Set(messages.filter((message): message is string => Boolean(message)))];
  return unique.length > 0 ? unique.join(" · ") : null;
}

async function hasOpenFollowUp(input: RecordAutomationInput, contactName: string, title?: string) {
  let query = input.supabase
    .from("follow_ups")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("contact_name", contactName)
    .in("status", ["Open", "Snoozed"])
    .limit(1);

  if (title) query = query.eq("title", title);

  const { data, error } = await query;
  if (error) throw error;
  return Boolean(data && data.length > 0);
}

async function hasRecentFollowUp(input: RecordAutomationInput, title: string, days: number) {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data, error } = await input.supabase
    .from("follow_ups")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("title", title)
    .gte("updated_at", cutoff)
    .limit(1);
  if (error) throw error;
  return Boolean(data && data.length > 0);
}

async function createFollowUp(
  input: RecordAutomationInput,
  followUp: {
    title: string;
    contactName: string;
    channel: string;
    dueAt: Date;
    priority: string;
    notes: string;
  },
) {
  const { error } = await input.supabase.from("follow_ups").insert({
    user_id: input.userId,
    organization_id: input.organizationId,
    title: followUp.title,
    contact_name: followUp.contactName,
    channel: followUp.channel,
    due_at: followUp.dueAt.toISOString(),
    priority: followUp.priority,
    status: "Open",
    notes: followUp.notes,
  });
  if (error) throw error;
}

async function completeFollowUp(input: RecordAutomationInput, title: string) {
  const { data, error } = await input.supabase
    .from("follow_ups")
    .update({ status: "Completed" })
    .eq("organization_id", input.organizationId)
    .eq("title", title)
    .in("status", ["Open", "Snoozed"])
    .select("id");
  if (error) throw error;
  return Boolean(data && data.length > 0);
}

async function findLead(input: RecordAutomationInput, contactName: string) {
  const { data, error } = await input.supabase
    .from("leads")
    .select("id,full_name,phone,email,status,priority,budget,preferred_destination,next_follow_up_date")
    .eq("organization_id", input.organizationId)
    .ilike("full_name", contactName)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  return (data?.[0] ?? null) as {
    id: string;
    full_name: string;
    phone: string;
    email: string | null;
    status: string;
    priority: string;
    budget: number | null;
    preferred_destination: string | null;
    next_follow_up_date: string | null;
  } | null;
}

/**
 * When a lead reaches Admitted or Payment complete, create the 360° student
 * profile automatically unless a profile with the same phone already exists.
 */
async function ensureStudentProfile(input: RecordAutomationInput, contactName: string) {
  const lead = await findLead(input, contactName);
  if (!lead) return null;

  const phone = text(lead.phone);
  if (!phone) return null;

  const { data: existing, error } = await input.supabase
    .from("students")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("phone", phone)
    .limit(1);
  if (error) throw error;
  if (existing && existing.length > 0) return null;

  const budget = emptyish(lead.budget) ? null : Number(lead.budget);
  const { error: insertError } = await input.supabase.from("students").insert({
    user_id: input.userId,
    organization_id: input.organizationId,
    full_name: lead.full_name,
    phone,
    email: emptyish(lead.email) ? null : text(lead.email),
    preferred_destination: emptyish(lead.preferred_destination) ? null : text(lead.preferred_destination),
    budget: budget !== null && Number.isFinite(budget) ? budget : null,
  });
  if (insertError) {
    if (insertError.code === "23505") return null;
    throw insertError;
  }

  return `Student profile auto-created: ${lead.full_name}`;
}

async function touchLead(input: RecordAutomationInput, contactName: string) {
  const lead = await findLead(input, contactName);
  if (!lead) return;

  const { error } = await input.supabase
    .from("leads")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", lead.id)
    .eq("organization_id", input.organizationId);
  if (error) throw error;
}

async function syncLeadFollowUpDate(input: RecordAutomationInput, contactName: string) {
  const lead = await findLead(input, contactName);
  if (!lead) return;

  const { data, error } = await input.supabase
    .from("follow_ups")
    .select("due_at")
    .eq("organization_id", input.organizationId)
    .eq("contact_name", contactName)
    .in("status", ["Open", "Snoozed"])
    .order("due_at", { ascending: true })
    .limit(1);
  if (error) throw error;

  const nextDue = data?.[0]?.due_at ? text(data[0].due_at).slice(0, 10) : null;
  const currentDue = emptyish(lead.next_follow_up_date) ? null : text(lead.next_follow_up_date).slice(0, 10);
  if (nextDue === currentDue) return;

  const { error: updateError } = await input.supabase
    .from("leads")
    .update({ next_follow_up_date: nextDue })
    .eq("id", lead.id)
    .eq("organization_id", input.organizationId);
  if (updateError) throw updateError;
}

async function advanceLeadStage(input: RecordAutomationInput, contactName: string, target: string) {
  const lead = await findLead(input, contactName);
  if (!lead) return null;

  const current = text(lead.status);
  const currentIndex = leadStageOrder.indexOf(current);
  const targetIndex = leadStageOrder.indexOf(target);
  if (currentIndex < 0 || targetIndex < 0 || targetIndex <= currentIndex) return null;

  const { error } = await input.supabase
    .from("leads")
    .update({ status: target })
    .eq("id", lead.id)
    .eq("organization_id", input.organizationId);
  if (error) throw error;
  return `Lead stage updated: ${contactName} moved to ${target}`;
}

async function applyLeadScore(input: RecordAutomationInput): Promise<LeadScoreOutcome> {
  const scored = scoreLead(input.record);
  const currentPriority = text(input.record.priority);
  const priority = escalatedPriority(currentPriority, scored.suggestedPriority);
  const changes: Record<string, unknown> = {};

  if (Number(input.record.lead_score) !== scored.score) changes.lead_score = scored.score;
  if (priority !== currentPriority) changes.priority = priority;
  if (Object.keys(changes).length === 0) return { priority, message: null };

  const leadId = text(input.record.id);
  if (!leadId) return { priority, message: null };

  let { error } = await input.supabase
    .from("leads")
    .update(changes)
    .eq("id", leadId)
    .eq("organization_id", input.organizationId);

  // The column is added by automation.sql. Keep event automation working on
  // projects that have not applied the latest SQL yet.
  let scoreStored = "lead_score" in changes;
  if (error && "lead_score" in changes && error.code === "42703") {
    scoreStored = false;
    delete changes.lead_score;
    if (Object.keys(changes).length > 0) {
      const retry = await input.supabase
        .from("leads")
        .update(changes)
        .eq("id", leadId)
        .eq("organization_id", input.organizationId);
      error = retry.error;
    } else {
      error = null;
    }
  }
  if (error) throw error;

  const message = priority !== currentPriority
    ? `Lead score ${scored.score}/100 · priority auto-escalated to ${priority}`
    : scoreStored
      ? `Lead score auto-updated: ${scored.score}/100`
      : null;
  return { priority, message };
}

async function assignCounsellor(input: RecordAutomationInput) {
  if (!emptyish(input.record.counselor_name)) return null;
  const leadId = text(input.record.id);
  if (!leadId) return null;

  const { data, error } = await input.supabase
    .from("leads")
    .select("counselor_name,status")
    .eq("organization_id", input.organizationId)
    .not("counselor_name", "is", null);
  if (error) throw error;

  const load = new Map<string, number>();
  for (const row of data ?? []) {
    const name = text(row.counselor_name);
    if (!name || terminalLeadStatuses.has(text(row.status))) continue;
    load.set(name, (load.get(name) ?? 0) + 1);
  }
  if (load.size === 0) return null;

  const [counsellor] = [...load.entries()].sort((left, right) =>
    left[1] - right[1] || left[0].localeCompare(right[0])
  )[0];

  const { error: updateError } = await input.supabase
    .from("leads")
    .update({ counselor_name: counsellor })
    .eq("id", leadId)
    .eq("organization_id", input.organizationId);
  if (updateError) throw updateError;

  return `Counsellor auto-assigned: ${counsellor}`;
}

function detectDripStep(title: string) {
  if (title.startsWith("First contact ·") || title.startsWith("Call hot lead ·")) return 1;
  const match = /^Drip ([2-4])\/4 ·/.exec(title);
  return match ? Number(match[1]) : null;
}

async function scheduleNextDripStep(input: RecordAutomationInput, contactName: string, completedStep: number) {
  const nextStep = dripSteps.find((step) => step.step === completedStep + 1);
  if (!nextStep) return null;

  const lead = await findLead(input, contactName);
  if (!lead || dripStopStatuses.has(text(lead.status))) return null;

  // If a counsellor has already scheduled any other task for this student,
  // let the human sequence take over instead of stacking automated touches.
  if (await hasOpenFollowUp(input, contactName)) return null;

  const title = `Drip ${nextStep.step}/4 · ${nextStep.label} · ${contactName}`;
  await createFollowUp(input, {
    title,
    contactName,
    channel: nextStep.channel,
    dueAt: addDays(new Date(), nextStep.delayDays),
    priority: nextStep.step === 4 ? "High" : "Medium",
    notes: `Automation: drip step ${nextStep.step}/4. The previous touch was completed; this keeps the sequence moving without manual scheduling.`,
  });

  return `Drip step ${nextStep.step}/4 scheduled: ${title}`;
}

async function automateLead(input: RecordAutomationInput) {
  const messages: Array<string | null> = [];
  const scored = await applyLeadScore(input);
  messages.push(scored.message);
  messages.push(await assignCounsellor(input));

  const status = text(input.record.status);
  const name = text(input.record.full_name);
  if (!status) return joinMessages(messages);

  if (name && ["Admitted", "Payment complete"].includes(status) && text(input.previous?.status) !== status) {
    messages.push(await ensureStudentProfile(input, name));
  }
  if (terminalLeadStatuses.has(status)) return joinMessages(messages);
  if (!name) return joinMessages(messages);

  const previousStatus = text(input.previous?.status);
  if (status !== "New" && previousStatus === "New") {
    await closeOutreachTasks(input, name);
    await syncLeadFollowUpDate(input, name);
  }

  if (status === "Documents" && previousStatus !== "Documents") {
    messages.push(await createDocumentChecklist(input, name));
  }

  const isNew = !input.previous;
  const becameHot = Boolean(input.previous)
    && text(input.previous?.priority) !== "Hot"
    && scored.priority === "Hot";
  const hotNeedsCall = scored.priority === "Hot" && (isNew || becameHot);
  const needsFirstContact = isNew && status === "New";
  if (!needsFirstContact && !hotNeedsCall) return joinMessages(messages);
  if (await hasOpenFollowUp(input, name)) return joinMessages(messages);

  const hot = scored.priority === "Hot";
  const due = parseDate(input.record.next_follow_up_date) ?? nextSlot(hot);
  const title = hot ? `Call hot lead · ${name}` : `First contact · ${name}`;

  await createFollowUp(input, {
    title,
    contactName: name,
    channel: "Call",
    dueAt: due,
    priority: hot ? "High" : "Medium",
    notes: `Auto-created when the lead was ${isNew ? "captured" : "marked hot"}. Drip step 1/4. Stage: ${status}.`,
  });
  await syncLeadFollowUpDate(input, name);

  messages.push(`Follow-up auto-created: ${title}`);
  return joinMessages(messages);
}

async function assignReceiptNumber(input: RecordAutomationInput) {
  if (!emptyish(input.record.receipt_number)) return null;
  const paymentId = text(input.record.id);
  if (!paymentId) return null;

  const year = new Date().getFullYear();
  const prefix = `VV-${year}-`;
  const { data, error } = await input.supabase
    .from("payments")
    .select("receipt_number")
    .eq("organization_id", input.organizationId)
    .ilike("receipt_number", `${prefix}%`);
  if (error) throw error;

  let highest = 0;
  for (const row of data ?? []) {
    const match = new RegExp(`^VV-${year}-(\\d+)$`).exec(text(row.receipt_number));
    if (match) highest = Math.max(highest, Number(match[1]));
  }

  const receipt = `${prefix}${String(highest + 1).padStart(4, "0")}`;
  const { error: updateError } = await input.supabase
    .from("payments")
    .update({ receipt_number: receipt })
    .eq("id", paymentId)
    .eq("organization_id", input.organizationId);
  if (updateError) throw updateError;

  return `Receipt auto-generated: ${receipt}`;
}

async function advancePaymentStage(input: RecordAutomationInput, studentName: string) {
  const lead = await findLead(input, studentName);
  if (!lead || text(lead.status) !== "Admitted") return null;

  const { error } = await input.supabase
    .from("leads")
    .update({ status: "Payment complete" })
    .eq("id", lead.id)
    .eq("organization_id", input.organizationId);
  if (error) throw error;
  return `Lead stage updated: ${studentName} moved to Payment complete`;
}

async function automatePayment(input: RecordAutomationInput) {
  const status = text(input.record.status);
  const previousStatus = text(input.previous?.status);
  const student = text(input.record.student_name);
  const feeType = text(input.record.fee_type) || "Fee";
  if (!student) return null;

  const messages: Array<string | null> = [];
  const title = `Payment reminder · ${student} · ${feeType} · ${text(input.record.due_date)}`;

  if (status === "Paid") {
    if (previousStatus !== "Paid") {
      const closed = await completeFollowUp(input, title);
      if (closed) messages.push(`Fee reminder closed: ${title}`);
    }
    messages.push(await assignReceiptNumber(input));
    if (feeType === "Tuition instalment") {
      messages.push(await advancePaymentStage(input, student));
    }
    await syncLeadFollowUpDate(input, student);
    return joinMessages(messages);
  }

  if (!outstandingPaymentStatuses.has(status)) return null;

  const due = parseDate(input.record.due_date);
  if (!due) return null;

  const horizon = new Date();
  horizon.setDate(horizon.getDate() + 3);
  horizon.setHours(23, 59, 59, 999);
  if (due.getTime() > horizon.getTime()) return null;
  if (await hasOpenFollowUp(input, student, title)) return null;
  if (await hasRecentFollowUp(input, title, 2)) return null;

  const overdue = due.getTime() < new Date().setHours(0, 0, 0, 0);
  await createFollowUp(input, {
    title,
    contactName: student,
    channel: "Call",
    dueAt: nextSlot(overdue),
    priority: overdue ? "High" : "Medium",
    notes: `Auto-created because the ${feeType.toLowerCase()} is due on ${text(input.record.due_date)}.`,
  });
  await syncLeadFollowUpDate(input, student);

  return `Fee reminder auto-created: ${title}`;
}

async function closeDocumentChecklistIfComplete(input: RecordAutomationInput, studentName: string) {
  const { data, error } = await input.supabase
    .from("documents")
    .select("document_type")
    .eq("organization_id", input.organizationId)
    .eq("student_name", studentName);
  if (error) throw error;

  const present = new Set((data ?? []).map((document) => text(document.document_type)));
  if (requiredDocumentTypes.some((documentType) => !present.has(documentType))) return null;

  const closed = await completeFollowUp(input, `Collect documents · ${studentName}`);
  return closed ? "Document checklist closed: all required documents collected" : null;
}

async function automateDocument(input: RecordAutomationInput) {
  const status = text(input.record.verification_status);
  const previousStatus = text(input.previous?.verification_status);
  const student = text(input.record.student_name);
  const documentType = text(input.record.document_type) || "Document";
  if (!student) return null;

  const title = `Verify document · ${student} · ${documentType}`;
  const messages: Array<string | null> = [];

  if (status === "Pending" && previousStatus !== "Pending") {
    if (!(await hasOpenFollowUp(input, student, title))) {
      await createFollowUp(input, {
        title,
        contactName: student,
        channel: "WhatsApp",
        dueAt: nextSlot(false),
        priority: "Medium",
        notes: `Auto-created because ${documentType} is pending verification.`,
      });
      messages.push(`Verification task auto-created: ${title}`);
    }
  } else if (previousStatus === "Pending" && status !== "Pending") {
    const closed = await completeFollowUp(input, title);
    if (closed) messages.push(`Verification task closed: ${title}`);
  }

  messages.push(await closeDocumentChecklistIfComplete(input, student));
  return joinMessages(messages);
}

async function createDocumentChecklist(input: RecordAutomationInput, studentName: string) {
  const student = text(studentName);
  if (!student) return null;

  const { data, error } = await input.supabase
    .from("documents")
    .select("document_type")
    .eq("organization_id", input.organizationId)
    .eq("student_name", student);
  if (error) throw error;

  const present = new Set((data ?? []).map((document) => text(document.document_type)));
  const missing = requiredDocumentTypes.filter((documentType) => !present.has(documentType));
  if (missing.length === 0) return null;

  const title = `Collect documents · ${student}`;
  if (await hasOpenFollowUp(input, student, title)) return null;

  await createFollowUp(input, {
    title,
    contactName: student,
    channel: "WhatsApp",
    dueAt: addDays(new Date(), 3),
    priority: "Medium",
    notes: `Automation: document checklist. Missing: ${missing.join(", ")}.`,
  });
  await syncLeadFollowUpDate(input, student);

  return `Document checklist auto-created: ${missing.length} missing document(s)`;
}

async function automateApplication(input: RecordAutomationInput) {
  const messages: Array<string | null> = [];
  const student = text(input.record.student_name);
  if (!student) return null;

  const status = text(input.record.status);
  const previousStatus = text(input.previous?.status);
  if (!input.previous || status !== previousStatus) {
    const target = applicationStageToLead[status];
    if (target) messages.push(await advanceLeadStage(input, student, target));
    if (status === "Admitted") messages.push(await ensureStudentProfile(input, student));

    if (input.previous && status !== previousStatus) {
      const closed = await completeFollowUp(input, `Application check-in · ${student}`);
      if (closed) messages.push("Application check-in task closed after a stage change");
    }
  }

  if (!input.previous) {
    messages.push(await createDocumentChecklist(input, student));
  }

  messages.push(await closeDocumentChecklistIfComplete(input, student));
  return joinMessages(messages);
}

async function closeOutreachTasks(input: RecordAutomationInput, student: string) {
  const firstContact = await completeFollowUp(input, `First contact · ${student}`);
  const hotLead = await completeFollowUp(input, `Call hot lead · ${student}`);
  const reengagement = await completeFollowUp(input, `Re-engagement · ${student}`);
  return { firstContact, hotLead, reengagement };
}

async function automateActivity(input: RecordAutomationInput) {
  const student = text(input.record.student_name);
  const activityType = text(input.record.activity_type);
  if (!student) return null;

  if (activityType === "Admission") {
    const messages: Array<string | null> = [
      await advanceLeadStage(input, student, "Admitted"),
      await ensureStudentProfile(input, student),
    ];
    const closed = await closeOutreachTasks(input, student);
    if (closed.firstContact || closed.hotLead || closed.reengagement) {
      messages.push("Outreach tasks closed after admission");
    }
    await syncLeadFollowUpDate(input, student);
    return joinMessages(messages);
  }
  if (!outreachActivityTypes.has(activityType)) return null;

  const messages: Array<string | null> = [
    await advanceLeadStage(input, student, "Contacted"),
  ];

  const closed = await closeOutreachTasks(input, student);
  if (closed.firstContact || closed.hotLead) {
    messages.push(await scheduleNextDripStep(input, student, 1));
  }
  if (closed.firstContact || closed.hotLead || closed.reengagement) {
    messages.push(`Outreach task closed after ${activityType.toLowerCase()} activity`);
  }

  await syncLeadFollowUpDate(input, student);
  return joinMessages(messages);
}

async function automateFollowUp(input: RecordAutomationInput) {
  const status = text(input.record.status);
  const previousStatus = text(input.previous?.status);
  const title = text(input.record.title);
  const contact = text(input.record.contact_name);
  if (!contact) return null;

  const messages: Array<string | null> = [];
  const justCompleted = status === "Completed" && previousStatus !== "Completed";

  if (justCompleted) {
    // A completed task means the lead was worked on. This also prevents the
    // stale-lead rule from creating the same re-engagement task again tomorrow.
    await touchLead(input, contact);

    if (title.startsWith("First contact ·") || title.startsWith("Call hot lead ·")) {
      messages.push(await advanceLeadStage(input, contact, "Contacted"));
    }

    const completedStep = detectDripStep(title);
    if (completedStep) {
      messages.push(await scheduleNextDripStep(input, contact, completedStep));
    }
  }

  await syncLeadFollowUpDate(input, contact);
  return joinMessages(messages);
}

/**
 * Event-driven automation that runs right after a CRM record is created or updated.
 * Returns a short description of the automatic action, if any.
 * Failures are logged and never block the original save response.
 */
export async function runRecordAutomation(input: RecordAutomationInput): Promise<string | null> {
  try {
    if (input.collection === "leads") return await automateLead(input);
    if (input.collection === "payments") return await automatePayment(input);
    if (input.collection === "documents") return await automateDocument(input);
    if (input.collection === "follow-ups") return await automateFollowUp(input);
    if (input.collection === "applications") return await automateApplication(input);
    if (input.collection === "activities") return await automateActivity(input);
    return null;
  } catch (error) {
    console.error(`Record automation failed for "${input.collection}".`, error);
    return null;
  }
}
