import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function normPhone(v: string) { return v.replace(/[^\d]/g, "").slice(-10); }
function normEmail(v: string) { return v.trim().toLowerCase(); }

export async function GET(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  const orgId = active.organization.organizationId;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const phone = normPhone(searchParams.get("phone") ?? "");
  const email = normEmail(searchParams.get("email") ?? "");
  if (!phone && !email && !id) return Response.json({ data: [] });

  let candidates: Record<string, unknown>[] = [];
  if (id) {
    const { data: lead } = await supabase.from("leads").select("id,full_name,phone,email,source,status,counselor_name,created_at").eq("organization_id", orgId).eq("id", id).maybeSingle();
    if (lead) {
      const p = normPhone(String(lead.phone ?? ""));
      const e = normEmail(String(lead.email ?? ""));
      const { data } = await supabase.from("leads").select("id,full_name,phone,email,source,status,counselor_name,created_at").eq("organization_id", orgId).neq("id", id).limit(200);
      candidates = (data ?? []).filter((r) => (p && normPhone(String(r.phone ?? "")) === p) || (e && normEmail(String(r.email ?? "")) === e));
    }
  } else {
    const { data } = await supabase.from("leads").select("id,full_name,phone,email,source,status,counselor_name,created_at").eq("organization_id", orgId).limit(500);
    candidates = (data ?? []).filter((r) => (phone && normPhone(String(r.phone ?? "")) === phone) || (email && normEmail(String(r.email ?? "")) === email));
  }

  return Response.json({ data: candidates.slice(0, 20) });
}
