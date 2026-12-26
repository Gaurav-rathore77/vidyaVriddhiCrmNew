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

export async function GET(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { searchParams } = new URL(request.url);
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const scope = isAdmin && searchParams.get("scope") === "team" ? "team" : "my";
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = today.slice(0, 8) + "01";
  const userFilter = scope === "my" ? user.id : null;

  const logsQ = supabase.from("staff_work_logs").select("*").eq("organization_id", organization.organizationId).gte("log_date", monthStart).lte("log_date", today);
  const todayLogQ = supabase.from("staff_work_logs").select("*").eq("organization_id", organization.organizationId).eq("log_date", today);
  const targetsQ = supabase.from("performance_targets").select("*").eq("organization_id", organization.organizationId).lte("period_start", today).gte("period_end", today);
  const tasksQ = supabase.from("tasks").select("id,status,due_at,assigned_to").eq("organization_id", organization.organizationId);
  const meetingsQ = supabase.from("meetings").select("id,status,start_at,host_user_id").eq("organization_id", organization.organizationId).gte("start_at", `${monthStart}T00:00:00`);
  const approvalsQ = supabase.from("approval_requests").select("id,status,requested_by").eq("organization_id", organization.organizationId);

  const [logsRes, todayRes, targetsRes, tasksRes, meetingsRes, approvalsRes] = await Promise.all([
    userFilter ? logsQ.eq("user_id", userFilter) : logsQ,
    userFilter ? todayLogQ.eq("user_id", userFilter) : todayLogQ,
    targetsQ,
    userFilter ? tasksQ.eq("assigned_to", userFilter) : tasksQ,
    userFilter ? meetingsQ.eq("host_user_id", userFilter) : meetingsQ,
    isAdmin ? approvalsQ : approvalsQ.eq("requested_by", user.id),
  ]);

  const logs = (logsRes.data ?? []) as Array<Record<string, unknown>>;
  const todayLogs = (todayRes.data ?? []) as Array<Record<string, unknown>>;
  const tasks = (tasksRes.data ?? []) as Array<Record<string, unknown>>;
  const meetings = (meetingsRes.data ?? []) as Array<Record<string, unknown>>;
  const approvals = (approvalsRes.data ?? []) as Array<Record<string, unknown>>;
  const targets = ((targetsRes.data ?? []) as Array<Record<string, unknown>>).filter((t) => scope === "team" ? t.user_id == null || true : (t.user_id == null || t.user_id === user.id));

  const sum = (k: string) => logs.reduce((n, r) => n + Number(r[k] || 0), 0);
  const todaySum = (k: string) => todayLogs.reduce((n, r) => n + Number(r[k] || 0), 0);

  const now = new Date().toISOString();
  const pendingTasks = tasks.filter((t) => ["todo","in_progress","review"].includes(String(t.status))).length;
  const overdueTasks = tasks.filter((t) => t.due_at && !["done","cancelled"].includes(String(t.status)) && String(t.due_at) < now).length;
  const completedTasks = tasks.filter((t) => t.status === "done").length;
  const meetingsConducted = meetings.filter((m) => m.status === "completed").length;
  const pendingApprovals = approvals.filter((a) => a.status === "pending").length;

  const actuals: Record<string, number> = {
    lead_contacts: sum("leads_contacted"),
    daily_calls: todaySum("calls_made"),
    follow_ups: sum("follow_ups_completed") + completedTasks, // blended: logged + completed tasks
    meetings: meetingsConducted || sum("meetings_conducted"),
    applications: sum("applications_processed"),
    admissions: sum("admissions_converted"),
    revenue: 0,
  };

  const targetProgress = targets.map((t) => {
    const metric = String(t.metric);
    const target = Number(t.target_value || 0);
    const actual = actuals[metric] ?? 0;
    const pct = target > 0 ? Math.min(999, Math.round((actual / target) * 100)) : 0;
    return { ...t, actual, progressPct: pct };
  });

  return Response.json({
    data: {
      today: {
        callsMade: todaySum("calls_made"),
        leadsContacted: todaySum("leads_contacted"),
        followUpsCompleted: todaySum("follow_ups_completed"),
        meetingsConducted: todaySum("meetings_conducted"),
        documentsVerified: todaySum("documents_verified"),
        applicationsProcessed: todaySum("applications_processed"),
        admissionsConverted: todaySum("admissions_converted"),
      },
      pendingWork: pendingTasks,
      overdueTasks,
      completedTasks,
      pendingApprovals,
      teamPerformance: {
        callsMade: sum("calls_made"),
        leadsContacted: sum("leads_contacted"),
        followUpsCompleted: sum("follow_ups_completed"),
        meetingsConducted: actuals.meetings,
        applicationsProcessed: sum("applications_processed"),
        admissionsConverted: sum("admissions_converted"),
      },
      targetProgress,
    },
    role: organization.role,
    scope,
  });
}
