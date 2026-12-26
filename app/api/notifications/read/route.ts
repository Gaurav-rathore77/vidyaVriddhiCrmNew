import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  const body = await request.json().catch(() => ({} as Record<string, unknown>));

  const now = new Date().toISOString();
  if (body?.all === true) {
    const { error: uErr } = await supabase.from("notifications").update({ read_at: now })
      .eq("organization_id", active.organization.organizationId).eq("user_id", user.id).is("read_at", null);
    if (uErr) return Response.json({ error: uErr.message }, { status: 500 });
    return Response.json({ ok: true });
  }

  const id = String(body?.id ?? "");
  if (!id) return Response.json({ error: "id or all=true required" }, { status: 400 });
  const { error: uErr } = await supabase.from("notifications").update({ read_at: now })
    .eq("id", id).eq("organization_id", active.organization.organizationId).eq("user_id", user.id);
  if (uErr) return Response.json({ error: uErr.message }, { status: 500 });
  return Response.json({ ok: true });
}
