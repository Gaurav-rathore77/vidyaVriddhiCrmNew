import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(error: string, status = 400, code?: string) { return Response.json({ error, code }, { status }); }

async function getAuth() {
  const supabase = await createClient();
  if (!supabase) return { error: jsonError("Supabase is not configured.", 503) } as const;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { error: jsonError("Unauthorized.", 401) } as const;
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return { error: Response.json({ error: active.error, code: active.code }, { status: active.status }) } as const;
  return { supabase, user, organization: active.organization } as const;
}

function csvEscape(v: unknown) { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

export async function GET(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const { searchParams } = new URL(request.url);
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const scope = searchParams.get("scope") || "my"; // my|team|all
  const status = searchParams.get("status");
  const priority = searchParams.get("priority");
  const category = searchParams.get("category");
  const assignee = searchParams.get("assignee");
  const due = searchParams.get("due"); // today|overdue|upcoming
  const q = searchParams.get("q")?.trim();
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") || 50)));
  const format = searchParams.get("format");

  let query = supabase.from("tasks").select("*, task_categories(id,name,slug)", { count: "exact" })
    .eq("organization_id", organization.organizationId).order("due_at", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false });
  if (scope === "my" || !isAdmin) query = query.eq("assigned_to", user.id);
  else if (scope === "team") { /* all org visible to admin by RLS; keep as all */ }
  if (status) query = query.eq("status", status);
  if (priority) query = query.eq("priority", priority);
  if (category) query = query.eq("category_id", category);
  if (assignee && isAdmin) query = query.eq("assigned_to", assignee);
  if (q) query = query.ilike("title", `%${q}%`);
  const nowIso = new Date().toISOString();
  const today = new Date().toISOString().slice(0, 10);
  if (due === "today") query = query.gte("due_at", `${today}T00:00:00`).lt("due_at", `${today}T23:59:59.999`);
  if (due === "overdue") query = query.lt("due_at", nowIso).not("status", "in", '("done","cancelled")');
  if (due === "upcoming") query = query.gt("due_at", nowIso).not("status", "in", '("done","cancelled")');

  if (format !== "csv") query = query.range((page - 1) * pageSize, page * pageSize - 1);
  const { data, error, count } = await query;
  if (error) return jsonError(error.message, 500);

  if (format === "csv") {
    const header = ["Title","Status","Priority","Category","Due","Assigned To","Created At"];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lines = [header.join(",")].concat((data ?? []).map((t: any) => [t.title,t.status,t.priority,t.task_categories?.name||"",t.due_at||"",t.assigned_to||"",t.created_at].map(csvEscape).join(",")));
    return new Response(lines.join("\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=tasks.csv" } });
  }

  const { data: categories } = await supabase.from("task_categories").select("*").eq("organization_id", organization.organizationId).eq("is_active", true).order("name");
  return Response.json({ data: data ?? [], categories: categories ?? [], count: count ?? 0, page, pageSize, role: organization.role, currentUserId: user.id });
}

export async function POST(request: Request) {
  const auth = await getAuth(); if ("error" in auth) return auth.error;
  const { supabase, user, organization } = auth;
  const body = await request.json().catch(() => ({}));
  const title = String(body?.title ?? "").trim();
  if (!title) return jsonError("Task title is required.");
  const isAdmin = organization.role === "owner" || organization.role === "admin";
  const assignedTo = body?.assignedTo ? String(body.assignedTo) : user.id;
  if (!isAdmin && assignedTo !== user.id) return jsonError("You can only assign tasks to yourself.", 403);

  const row = {
    organization_id: organization.organizationId,
    title,
    description: body?.description ? String(body.description) : null,
    category_id: body?.categoryId || null,
    priority: ["Low","Medium","High","Urgent"].includes(body?.priority) ? body.priority : "Medium",
    status: ["todo","in_progress","review","done","cancelled"].includes(body?.status) ? body.status : "todo",
    due_at: body?.dueAt || null,
    assigned_to: assignedTo,
    created_by: user.id,
    attachment_url: body?.attachmentUrl ? String(body.attachmentUrl) : null,
    lead_id: body?.leadId || null,
    student_id: body?.studentId || null,
    application_id: body?.applicationId || null,
    payment_id: body?.paymentId || null,
    conversation_id: body?.conversationId || null,
    is_recurring: Boolean(body?.isRecurring),
    recurrence_type: body?.recurrenceType || null,
    recurrence_interval: body?.recurrenceInterval ? Number(body.recurrenceInterval) : null,
    recurrence_end_at: body?.recurrenceEndAt || null,
  };

  const { data, error } = await supabase.from("tasks").insert(row).select("*, task_categories(id,name,slug)").single();
  if (error) return jsonError(error.message, 500);
  await supabase.from("task_activity").insert({ organization_id: organization.organizationId, task_id: data.id, user_id: user.id, action: "created", details: { title } });
  if (assignedTo && assignedTo !== user.id) {
    await supabase.from("notifications").insert({ organization_id: organization.organizationId, user_id: assignedTo, type: "task_assigned", title: "New task assigned", body: title, entity_type: "task", entity_id: data.id });
  }
  return Response.json({ data }, { status: 201 });
}
