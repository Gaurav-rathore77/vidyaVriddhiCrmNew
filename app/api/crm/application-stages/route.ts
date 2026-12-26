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
  const { data, error: qErr } = await supabase.from("application_stages").select("*").eq("organization_id", active.organization.organizationId).order("sort_order");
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
  const body = await request.json().catch(() => ({}));
  const name = String(body?.name ?? "").trim();
  if (!name) return Response.json({ error: "Name is required." }, { status: 400 });
  const { data, error: insErr } = await supabase.from("application_stages").insert({ organization_id: active.organization.organizationId, name, sort_order: Number(body?.sortOrder ?? 100), is_active: body?.isActive !== false }).select("*").single();
  if (insErr) return Response.json({ error: insErr.message }, { status: 500 });
  return Response.json({ data }, { status: 201 });
}
