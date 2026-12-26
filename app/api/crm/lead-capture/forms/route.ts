import { randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function slugify(v: string) { return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "form"; }

export async function GET() {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  const { data, error: qErr } = await supabase.from("lead_capture_forms").select("*").eq("organization_id", active.organization.organizationId).order("created_at", { ascending: false });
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
  const row = {
    organization_id: active.organization.organizationId,
    name,
    slug: slugify(String(body?.slug || name)),
    public_key: randomBytes(18).toString("hex"),
    is_active: body?.isActive !== false,
    default_source: body?.defaultSource || "Website",
    default_counselor_name: body?.defaultCounselorName || null,
    welcome_template_name: body?.welcomeTemplateName || null,
    welcome_template_language: body?.welcomeTemplateLanguage || null,
    fields_json: Array.isArray(body?.fieldsJson) ? body.fieldsJson : [],
    mapping_json: body?.mappingJson && typeof body.mappingJson === "object" ? body.mappingJson : {},
    created_by: user.id,
  };
  const { data, error: insErr } = await supabase.from("lead_capture_forms").insert(row).select("*").single();
  if (insErr) return Response.json({ error: insErr.message }, { status: 500 });
  return Response.json({ data }, { status: 201 });
}
