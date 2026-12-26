import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hashKey(key: string) { return createHash("sha256").update(key).digest("hex"); }

export async function GET() {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  if (active.organization.role !== "owner" && active.organization.role !== "admin") return Response.json({ error: "Forbidden." }, { status: 403 });
  const { data, error: qErr } = await supabase.from("api_keys").select("id,name,key_prefix,scopes,is_active,last_used_at,created_at,revoked_at").eq("organization_id", active.organization.organizationId).order("created_at", { ascending: false });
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
  if (!name) return Response.json({ error: "name is required" }, { status: 400 });
  const raw = `vvcrm_${randomBytes(24).toString("hex")}`;
  const row = { organization_id: active.organization.organizationId, name, key_prefix: raw.slice(0, 12), key_hash: hashKey(raw), scopes: Array.isArray(body.scopes) ? body.scopes : [], created_by: user.id };
  const { data, error: insErr } = await supabase.from("api_keys").insert(row).select("id,name,key_prefix,scopes,is_active,created_at").single();
  if (insErr) return Response.json({ error: insErr.message }, { status: 500 });
  return Response.json({ data, secretKey: raw }); // shown once
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  if (active.organization.role !== "owner" && active.organization.role !== "admin") return Response.json({ error: "Forbidden." }, { status: 403 });
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return Response.json({ error: "id required" }, { status: 400 });
  const { error: uErr } = await supabase.from("api_keys").update({ is_active: false, revoked_at: new Date().toISOString() }).eq("id", id).eq("organization_id", active.organization.organizationId);
  if (uErr) return Response.json({ error: uErr.message }, { status: 500 });
  return Response.json({ ok: true });
}
