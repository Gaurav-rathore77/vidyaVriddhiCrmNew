import type { SupabaseClient } from "@supabase/supabase-js";

export type NotificationInput = {
  organizationId: string;
  userId: string;
  type: string;
  title: string;
  body?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  link?: string | null;
  dedupeKey?: string | null;
  priority?: "low" | "normal" | "high";
  metadata?: Record<string, unknown>;
};

export async function createNotification(supabase: SupabaseClient, input: NotificationInput) {
  const row = {
    organization_id: input.organizationId,
    user_id: input.userId,
    type: input.type,
    title: input.title,
    body: input.body ?? null,
    entity_type: input.entityType ?? null,
    entity_id: input.entityId ?? null,
    link: input.link ?? null,
    dedupe_key: input.dedupeKey ?? null,
    priority: input.priority ?? "normal",
    metadata: input.metadata ?? {},
  };

  const { data, error } = await supabase.from("notifications").insert(row).select("id").maybeSingle();
  if (error) {
    // ignore unique dedupe conflicts
    const code = (error as { code?: string }).code;
    if (code === "23505") return { ok: true as const, deduped: true as const };
    return { ok: false as const, error: error.message };
  }

  // record in-app delivery log (best-effort)
  if (data?.id) {
    await supabase.from("notification_delivery_logs").insert({
      organization_id: input.organizationId,
      notification_id: data.id,
      user_id: input.userId,
      channel: "in_app",
      status: "sent",
      payload: { type: input.type },
    });
  }
  return { ok: true as const, deduped: false as const, id: data?.id };
}
