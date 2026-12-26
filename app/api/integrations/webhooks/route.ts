import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  if (active.organization.role !== "owner" && active.organization.role !== "admin") return Response.json({ error: "Forbidden." }, { status: 403 });
  const { data, error: qErr } = await supabase.from("webhook_endpoints").select("id,name,url,events,is_active,created_at").eq("organization_id", active.organization.organizationId).order("created_at", { ascending: false });
  if (qErr) return Response.json({ error: qErr.message }, { status: 500 });
  return Response.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  if (active.organization.role !== "owner" && active.organization.role !== "admin") return Response.json({ error: "Forbidden." }, { status: 403 });
  const body = await request.json().catch(() => ({} as Record<string, unknown>)) as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  const url = String(body.url ?? "").trim();
  if (!name || !url) return Response.json({ error: "name and url are required" }, { status: 400 });
  const { data, error: insErr } = await supabase.from("webhook_endpoints").insert({
    organization_id: active.organization.organizationId,
    name,
    url,
    events: Array.isArray(body.events) ? body.events : [],
    created_by: user.id,
  }).select("id,name,url,events,is_active,created_at").single();
  if (insErr) return Response.json({ error: insErr.message }, { status: 500 });
  return Response.json({ data }, { status: 201 });
}
