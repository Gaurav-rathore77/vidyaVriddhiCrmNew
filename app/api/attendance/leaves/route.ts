import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(error: string, status = 400, code?: string) {
  return Response.json({ error, code }, { status });
}

async function getAuth() {
  const supabase = await createClient();
  if (!supabase) return { error: jsonError("Supabase is not configured.", 503, "SUPABASE_NOT_CONFIGURED") } as const;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { error: jsonError("Unauthorized.", 401, "UNAUTHENTICATED") } as const;
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return { error: Response.json({ error: active.error, code: active.code }, { status: active.status }) } as const;
  return { supabase, user, organization: active.organization } as const;
}

export async function GET(request: Request) {
  const auth = await getAuth();
  if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { searchParams } = new URL(request.url);
  const scope = searchParams.get("scope") === "team" && (organization.role === "owner" || organization.role === "admin") ? "team" : "me";
  const status = searchParams.get("status");

  let q = supabase.from("leave_requests")
    .select("*, leave_types(id,name,code)")
    .eq("organization_id", organization.organizationId)
    .order("created_at", { ascending: false }).limit(200);
  if (scope === "me") q = q.eq("user_id", user.id);
  if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) return jsonError(error.message, 500);

  const { data: leaveTypes } = await supabase.from("leave_types").select("*")
    .eq("organization_id", organization.organizationId).eq("is_active", true).order("name");

  // balances for current user
  const year = new Date().getFullYear();
  const { data: balances } = await supabase.from("leave_balances").select("*, leave_types(name,code)")
    .eq("organization_id", organization.organizationId).eq("user_id", user.id).eq("year", year);

  return Response.json({ data: data ?? [], leaveTypes: leaveTypes ?? [], balances: balances ?? [], scope, role: organization.role, currentUserId: user.id });
}

export async function POST(request: Request) {
  const auth = await getAuth();
  if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const body = await request.json().catch(() => null);
  const leaveTypeId = String(body?.leaveTypeId ?? "");
  const startDate = String(body?.startDate ?? "");
  const endDate = String(body?.endDate ?? "");
  const reason = String(body?.reason ?? "").trim();
  const attachmentUrl = body?.attachmentUrl ? String(body.attachmentUrl) : null;

  if (!leaveTypeId || !startDate || !endDate || !reason) return jsonError("Leave type, dates and reason are required.");
  if (endDate < startDate) return jsonError("End date cannot be before start date.");

  const { data: leaveType } = await supabase.from("leave_types").select("id,code,annual_quota").eq("id", leaveTypeId).eq("organization_id", organization.organizationId).maybeSingle();
  if (!leaveType) return jsonError("Invalid leave type.", 400);

  // Prevent overlapping pending/approved requests
  const { data: overlaps } = await supabase.from("leave_requests").select("id,start_date,end_date,status")
    .eq("organization_id", organization.organizationId).eq("user_id", user.id)
    .in("status", ["pending", "approved"])
    .lte("start_date", endDate).gte("end_date", startDate);
  if ((overlaps ?? []).length > 0) return jsonError("This leave request overlaps with an existing pending/approved request.", 409, "LEAVE_OVERLAP");

  const { data, error } = await supabase.from("leave_requests").insert({
    organization_id: organization.organizationId,
    user_id: user.id,
    leave_type_id: leaveTypeId,
    start_date: startDate,
    end_date: endDate,
    reason,
    attachment_url: attachmentUrl,
    status: "pending",
  }).select("*, leave_types(id,name,code)").single();
  if (error) return jsonError(error.message, 500);

  // Ensure balance row exists
  const year = new Date(startDate).getFullYear();
  await supabase.from("leave_balances").upsert({
    organization_id: organization.organizationId,
    user_id: user.id,
    leave_type_id: leaveTypeId,
    year,
    allocated: Number(leaveType.annual_quota ?? 0),
    used: 0,
  }, { onConflict: "organization_id,user_id,leave_type_id,year", ignoreDuplicates: true });

  return Response.json({ data, message: "Leave request submitted." }, { status: 201 });
}
