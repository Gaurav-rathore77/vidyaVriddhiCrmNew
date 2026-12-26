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
  const { data, error: qErr } = await supabase.from("call_logs").select("*").eq("organization_id", active.organization.organizationId).order("created_at", { ascending: false }).limit(200);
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
  const phone = String(body.phone_number ?? body.phone ?? "").trim();
  if (!phone) return Response.json({ error: "phone_number is required" }, { status: 400 });
  const row = {
    organization_id: active.organization.organizationId,
    direction: body.direction === "inbound" ? "inbound" : "outbound",
    status: String(body.status || "logged"),
    phone_number: phone,
    duration_seconds: Number(body.duration_seconds || 0),
    notes: body.notes ? String(body.notes) : null,
    recording_url: body.recording_url ? String(body.recording_url) : null,
    provider: body.provider ? String(body.provider) : null,
    lead_id: body.lead_id || null,
    student_id: body.student_id || null,
    counselor_user_id: body.counselor_user_id || user.id,
    next_follow_up_at: body.next_follow_up_at || null,
    started_at: body.started_at || null,
    created_by: user.id,
  };
  const { data, error: insErr } = await supabase.from("call_logs").insert(row).select("*").single();
  if (insErr) return Response.json({ error: insErr.message }, { status: 500 });
  return Response.json({ data }, { status: 201 });
}
