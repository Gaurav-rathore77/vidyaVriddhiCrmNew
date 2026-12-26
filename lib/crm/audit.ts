import type { SupabaseClient } from "@supabase/supabase-js";

export async function logAudit(input: {
  supabase: SupabaseClient;
  organizationId: string;
  actorId?: string | null;
  entityType: string;
  entityId?: string | null;
  action: string;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
}) {
  try {
    await input.supabase.from("crm_audit_logs").insert({
      organization_id: input.organizationId,
      actor_id: input.actorId ?? null,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      action: input.action,
      old_values: input.oldValues ?? null,
      new_values: input.newValues ?? null,
      metadata: input.metadata ?? {},
    });
  } catch {
    // best-effort; never block primary action
  }
}
