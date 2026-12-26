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

export async function GET() {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization, user } = auth;
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  let q = supabase.from("counselor_availability").select("*").eq("organization_id", organization.organizationId).order("weekday").order("start_time");
  if (!isAdmin) q = q.eq("user_id", user.id);
  const { data, error } = await q;
  if (error) return jsonError(error.message, 500);
  return Response.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization, user } = auth;
  const body = await request.json().catch(() => ({}));
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const userId = body?.userId ? String(body.userId) : user.id;
  if (!isAdmin && userId !== user.id) return jsonError("Forbidden.", 403);
  const weekday = Number(body?.weekday);
  const startTime = String(body?.startTime || "");
  const endTime = String(body?.endTime || "");
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return jsonError("Invalid weekday.");
  if (!startTime || !endTime || endTime <= startTime) return jsonError("Invalid time range.");
  const { data, error } = await supabase.from("counselor_availability").insert({
    organization_id: organization.organizationId, user_id: userId, weekday, start_time: startTime, end_time: endTime, is_active: body?.isActive !== false,
  }).select("*").single();
  if (error) return jsonError(error.message, 500);
  return Response.json({ data }, { status: 201 });
}

export async function DELETE(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, organization, user } = auth;
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return jsonError("id required");
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  let q = supabase.from("counselor_availability").delete().eq("id", id).eq("organization_id", organization.organizationId);
  if (!isAdmin) q = q.eq("user_id", user.id);
  const { error } = await q;
  if (error) return jsonError(error.message, 500);
  return Response.json({ ok: true });
}
