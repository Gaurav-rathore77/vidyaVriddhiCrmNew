import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function jsonError(error: string, status = 400) { return Response.json({ error }, { status }); }

async function getAuth() {
  const supabase = await createClient();
  if (!supabase) return { error: jsonError("Supabase is not configured.", 503) } as const;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { error: jsonError("Unauthorized.", 401) } as const;
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return { error: Response.json({ error: active.error, code: active.code }, { status: active.status }) } as const;
  return { supabase, user, organization: active.organization } as const;
}

export async function GET(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization } = auth;
  const { searchParams } = new URL(request.url);
  const entityType = searchParams.get("entityType");
  const entityId = searchParams.get("entityId");
  let q = supabase.from("internal_comments").select("*").eq("organization_id", organization.organizationId).order("created_at", { ascending: false }).limit(100);
  if (entityType) q = q.eq("entity_type", entityType);
  if (entityId) q = q.eq("entity_id", entityId);
  const { data, error } = await q;
  if (error) return jsonError(error.message, 500);
  return Response.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization, user } = auth;
  const body = await request.json().catch(() => ({}));
  const entityType = String(body?.entityType || "");
  const entityId = String(body?.entityId || "");
  const comment = String(body?.comment || "").trim();
  if (!["lead","student","application"].includes(entityType)) return jsonError("Invalid entityType.");
  if (!entityId || !comment) return jsonError("entityId and comment are required.");
  const { data, error } = await supabase.from("internal_comments").insert({ organization_id: organization.organizationId, entity_type: entityType, entity_id: entityId, user_id: user.id, comment }).select("*").single();
  if (error) return jsonError(error.message, 500);
  await supabase.from("activity_history").insert({ organization_id: organization.organizationId, actor_id: user.id, entity_type: entityType, entity_id: entityId, action: "internal_comment_added", details: { commentId: data.id } });
  return Response.json({ data }, { status: 201 });
}
