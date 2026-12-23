export type LocalTemplateStatus = "pending" | "approved" | "rejected" | "paused" | "disabled";

/** Meta is the only source of truth for template approval. */
export function mapMetaTemplateStatus(status: string | null | undefined): LocalTemplateStatus {
  switch (String(status ?? "").toUpperCase()) {
    case "APPROVED":
      return "approved";
    case "REJECTED":
      return "rejected";
    case "PAUSED":
      return "paused";
    case "DISABLED":
    case "DELETED":
    case "PENDING_DELETION":
      return "disabled";
    default:
      return "pending";
  }
}

export function normalizeTemplateCategory(category: string | null | undefined): "marketing" | "utility" | "authentication" {
  const value = String(category ?? "").toLowerCase();
  if (value === "marketing" || value === "authentication") return value;
  return "utility";
}

export function templateVariableCount(components: unknown): number {
  const serialized = JSON.stringify(components ?? []);
  let max = 0;
  for (const match of serialized.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
    max = Math.max(max, Number(match[1]) || 0);
  }
  return max;
}
