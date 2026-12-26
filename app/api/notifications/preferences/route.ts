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
  const { data, error: qErr } = await supabase.from("notification_preferences").select("*").eq("organization_id", active.organization.organizationId).eq("user_id", user.id).order("type");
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
  const body = await request.json().catch(() => ({} as Record<string, unknown>)) as Record<string, unknown>;
  const type = String(body.type ?? "").trim();
  if (!type) return Response.json({ error: "type required" }, { status: 400 });
  const row = {
    organization_id: active.organization.organizationId,
    user_id: user.id,
    type,
    in_app: body.inApp !== false,
    email: body.email === true,
    whatsapp: body.whatsapp === true,
  };
  const { data, error: upErr } = await supabase.from("notification_preferences").upsert(row, { onConflict: "organization_id,user_id,type" }).select("*").single();
  if (upErr) return Response.json({ error: upErr.message }, { status: 500 });
  return Response.json({ data });
}
