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

function dayCount(start: string, end: string) {
  const a = new Date(start + "T00:00:00Z").getTime();
  const b = new Date(end + "T00:00:00Z").getTime();
  return Math.floor((b - a) / 86400000) + 1;
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await getAuth();
  if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const action = String(body?.action ?? ""); // approve | reject | cancel
  const comment = body?.comment ? String(body.comment) : null;

  const { data: leave, error } = await supabase.from("leave_requests").select("*")
    .eq("id", id).eq("organization_id", organization.organizationId).maybeSingle();
  if (error) return jsonError(error.message, 500);
  if (!leave) return jsonError("Leave request not found.", 404);

  const isAdmin = organization.role === "owner" || organization.role === "admin";

  if (action === "cancel") {
    if (leave.user_id !== user.id && !isAdmin) return jsonError("Forbidden.", 403);
    if (leave.status !== "pending") return jsonError("Only pending requests can be cancelled.", 409);
    const { data, error: upErr } = await supabase.from("leave_requests").update({ status: "cancelled", review_comment: comment })
      .eq("id", id).eq("organization_id", organization.organizationId).select("*, leave_types(id,name,code)").single();
    if (upErr) return jsonError(upErr.message, 500);
    return Response.json({ data, message: "Leave request cancelled." });
  }

  if (action !== "approve" && action !== "reject") return jsonError("Invalid action.");
  if (!isAdmin) return jsonError("Only workspace admins can approve or reject leave.", 403);
  if (leave.status !== "pending") return jsonError("Only pending requests can be reviewed.", 409);

  const nextStatus = action === "approve" ? "approved" : "rejected";
  const { data, error: upErr } = await supabase.from("leave_requests").update({
    status: nextStatus,
    reviewed_by: user.id,
    reviewed_at: new Date().toISOString(),
    review_comment: comment,
  }).eq("id", id).eq("organization_id", organization.organizationId).select("*, leave_types(id,name,code)").single();
  if (upErr) return jsonError(upErr.message, 500);

  if (nextStatus === "approved") {
    const year = new Date(leave.start_date).getFullYear();
    const days = dayCount(leave.start_date, leave.end_date);
    // upsert balance and increment used
    const { data: bal } = await supabase.from("leave_balances").select("id,used,allocated")
      .eq("organization_id", organization.organizationId).eq("user_id", leave.user_id)
      .eq("leave_type_id", leave.leave_type_id).eq("year", year).maybeSingle();
    if (bal) {
      await supabase.from("leave_balances").update({ used: Number(bal.used ?? 0) + days }).eq("id", bal.id);
    } else {
      const { data: lt } = await supabase.from("leave_types").select("annual_quota").eq("id", leave.leave_type_id).maybeSingle();
      await supabase.from("leave_balances").insert({
        organization_id: organization.organizationId, user_id: leave.user_id, leave_type_id: leave.leave_type_id,
        year, allocated: Number(lt?.annual_quota ?? 0), used: days,
      });
    }

    // Mark attendance days as on_leave (best effort, no overwrite of existing check-ins)
    for (let d = new Date(leave.start_date + "T00:00:00Z"); d <= new Date(leave.end_date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
      const dateStr = d.toISOString().slice(0, 10);
      const { data: dayRow } = await supabase.from("attendance_days").select("id,first_check_in_at")
        .eq("organization_id", organization.organizationId).eq("user_id", leave.user_id).eq("attendance_date", dateStr).maybeSingle();
      if (!dayRow) {
        await supabase.from("attendance_days").insert({ organization_id: organization.organizationId, user_id: leave.user_id, attendance_date: dateStr, status: "on_leave", source: "system" });
      } else if (!dayRow.first_check_in_at) {
        await supabase.from("attendance_days").update({ status: "on_leave" }).eq("id", dayRow.id);
      }
    }
  }

  return Response.json({ data, message: nextStatus === "approved" ? "Leave approved." : "Leave rejected." });
}
