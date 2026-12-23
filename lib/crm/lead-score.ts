export type LeadPriority = "Hot" | "Warm" | "Cold";

export type LeadScoreInput = {
  source?: unknown;
  budget?: unknown;
  email?: unknown;
  preferred_destination?: unknown;
  next_follow_up_date?: unknown;
};

export type LeadScoreResult = {
  score: number;
  suggestedPriority: LeadPriority;
};

export const leadPriorityOrder: Record<LeadPriority, number> = {
  Cold: 0,
  Warm: 1,
  Hot: 2,
};

const sourceScores: Record<string, number> = {
  Referral: 25,
  "Walk-in": 20,
  Website: 15,
  Google: 12,
  Instagram: 10,
  Facebook: 8,
  Other: 5,
};

function text(value: unknown) {
  return String(value ?? "").trim();
}

/**
 * Scores a lead from the signals already captured in the CRM.
 * The score never downgrades a priority a counsellor set manually.
 */
export function scoreLead(input: LeadScoreInput): LeadScoreResult {
  let score = 5; // A phone number is mandatory, so every lead starts with a base score.
  score += sourceScores[text(input.source)] ?? 5;

  const budget = Number(input.budget);
  if (Number.isFinite(budget) && budget > 0) {
    if (budget >= 1_500_000) score += 25;
    else if (budget >= 1_000_000) score += 20;
    else if (budget >= 700_000) score += 15;
    else if (budget >= 500_000) score += 10;
    else score += 5;
  }

  if (text(input.email)) score += 10;
  if (text(input.preferred_destination)) score += 10;
  if (text(input.next_follow_up_date)) score += 5;

  const clamped = Math.max(0, Math.min(100, score));
  const suggestedPriority: LeadPriority = clamped >= 70 ? "Hot" : clamped >= 45 ? "Warm" : "Cold";
  return { score: clamped, suggestedPriority };
}

export function escalatedPriority(current: unknown, suggested: LeadPriority): LeadPriority {
  const currentPriority = text(current);
  if (!(currentPriority in leadPriorityOrder)) return suggested;
  return leadPriorityOrder[suggested] > leadPriorityOrder[currentPriority as LeadPriority]
    ? suggested
    : (currentPriority as LeadPriority);
}
