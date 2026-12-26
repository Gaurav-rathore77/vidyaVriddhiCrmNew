import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  const { searchParams } = new URL(request.url);
  const unreadOnly = searchParams.get("unread") === "1";
  const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 30)));

  let q = supabase.from("notifications")
    .select("id,type,title,body,entity_type,entity_id,link,priority,read_at,created_at")
    .eq("organization_id", active.organization.organizationId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (unreadOnly) q = q.is("read_at", null);
  const { data, error: qErr } = await q;
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });

  const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true })
    .eq("organization_id", active.organization.organizationId).eq("user_id", user.id).is("read_at", null);

  return Response.json({ data: data ?? [], unreadCount: count ?? 0 });
}
