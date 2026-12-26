/* eslint-disable @typescript-eslint/no-explicit-any */
import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function startOfDay(d: Date) { const x = new Date(d); x.setHours(0,0,0,0); return x; }
function iso(d: Date) { return d.toISOString(); }

function rangeFromPreset(preset: string, from?: string | null, to?: string | null) {
  const now = new Date();
  const today = startOfDay(now);
  if (preset === "today") return { from: iso(today), to: iso(new Date(today.getTime()+86400000)) };
  if (preset === "yesterday") { const y = new Date(today.getTime()-86400000); return { from: iso(y), to: iso(today) }; }
  if (preset === "this_week") { const d = new Date(today); d.setDate(d.getDate()-d.getDay()); return { from: iso(d), to: iso(new Date(today.getTime()+86400000)) }; }
  if (preset === "this_month") return { from: iso(new Date(today.getFullYear(), today.getMonth(), 1)), to: iso(new Date(today.getTime()+86400000)) };
  if (preset === "last_month") { const s = new Date(today.getFullYear(), today.getMonth()-1, 1); const e = new Date(today.getFullYear(), today.getMonth(), 1); return { from: iso(s), to: iso(e) }; }
  if (preset === "custom" && from) return { from, to: to || iso(new Date(today.getTime()+86400000)) };
  return { from: null as string|null, to: null as string|null };
}

export async function GET(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });
  const orgId = active.organization.organizationId;

  const { searchParams } = new URL(request.url);
  const preset = searchParams.get("range") || "this_month";
  const { from, to } = rangeFromPreset(preset, searchParams.get("from"), searchParams.get("to"));
  const source = searchParams.get("source")?.trim() || "";
  const counselor = searchParams.get("counselor")?.trim() || "";
  const course = searchParams.get("course")?.trim() || "";

  const dateFilter = (q: any, col: string) => { let qq = q; if (from) qq = qq.gte(col, from); if (to) qq = qq.lt(col, to); return qq; };

  let leadsQ = supabase.from("leads").select("id,status,source,counselor_name,preferred_destination,course_interest,created_at,next_follow_up_date,full_name").eq("organization_id", orgId);
  if (source) leadsQ = leadsQ.eq("source", source);
  if (counselor) leadsQ = leadsQ.eq("counselor_name", counselor);
  if (course) leadsQ = leadsQ.or(`preferred_destination.ilike.%${course}%,course_interest.ilike.%${course}%`);
  leadsQ = dateFilter(leadsQ, "created_at").limit(5000);

  let appsQ = supabase.from("applications").select("id,status,course,student_name,counselor_name,created_at,last_updated").eq("organization_id", orgId);
  if (counselor) appsQ = appsQ.eq("counselor_name", counselor);
  if (course) appsQ = appsQ.ilike("course", `%${course}%`);
  appsQ = dateFilter(appsQ, "created_at").limit(5000);

  let paymentsQ = supabase.from("payments").select("id,amount,status,fee_type,created_at,due_date,student_name").eq("organization_id", orgId);
  paymentsQ = dateFilter(paymentsQ, "created_at").limit(5000);

  const [leadsRes, appsRes, paymentsRes, studentsRes, tasksRes, meetingsRes, waMsgRes, waConvRes] = await Promise.all([
    leadsQ,
    appsQ,
    paymentsQ,
    supabase.from("students").select("id,created_at", { count: "exact", head: false }).eq("organization_id", orgId).limit(5000),
    supabase.from("tasks").select("id,status,due_at,assigned_to,created_at").eq("organization_id", orgId).limit(5000),
    supabase.from("meetings").select("id,status,start_at,host_user_id,created_at").eq("organization_id", orgId).limit(5000),
    dateFilter(supabase.from("whatsapp_messages").select("id,direction,status,sender_user_id,message_timestamp").eq("organization_id", orgId), "message_timestamp").limit(5000),
    supabase.from("whatsapp_conversations").select("id,assigned_user_id,status").eq("organization_id", orgId).limit(5000),
  ]);

  const leads = (leadsRes.data ?? []) as any[];
  const apps = (appsRes.data ?? []) as any[];
  const payments = (paymentsRes.data ?? []) as any[];
  const students = (studentsRes.data ?? []) as any[];
  const tasks = (tasksRes.data ?? []) as any[];
  const meetings = (meetingsRes.data ?? []) as any[];
  const waMsgs = (waMsgRes.data ?? []) as any[];
  const waConvs = (waConvRes.data ?? []) as any[];

  const nowIso = new Date().toISOString();
  const totalLeads = leads.length;
  const newLeads = leads.filter(l => l.status === "New").length;
  const contactedLeads = leads.filter(l => ["Contacted","Interested","Documents","Applied","Offer letter","Admitted","Payment complete"].includes(l.status)).length;
  const activeStudents = students.length;
  const applications = apps.length;
  const admissions = apps.filter(a => a.status === "Admitted").length;
  const totalRevenue = payments.filter(p => p.status === "Paid").reduce((n,p)=>n+Number(p.amount||0),0);
  const pendingPayments = payments.filter(p => ["Pending","Partially paid"].includes(p.status)).reduce((n,p)=>n+Number(p.amount||0),0);
  const overdueTasks = tasks.filter(t => t.due_at && !["done","cancelled"].includes(t.status) && t.due_at < nowIso).length;
  const upcomingMeetings = meetings.filter(m => m.status === "scheduled" && m.start_at >= nowIso).length;

  // funnel
  const leadGenerated = totalLeads;
  const contacted = contactedLeads;
  const counseling = leads.filter(l => ["Interested","Documents","Applied","Offer letter","Admitted","Payment complete"].includes(l.status)).length;
  const application = leads.filter(l => ["Applied","Offer letter","Admitted","Payment complete"].includes(l.status)).length || apps.length;
  const offer = leads.filter(l => ["Offer letter","Admitted","Payment complete"].includes(l.status)).length || apps.filter(a => ["Offer letter","Visa","Admitted"].includes(a.status)).length;
  const admission = leads.filter(l => ["Admitted","Payment complete"].includes(l.status)).length || admissions;
  const enrolled = leads.filter(l => l.status === "Payment complete").length;
  const funnel = [
    { stage: "Lead Generated", count: leadGenerated },
    { stage: "Contacted", count: contacted },
    { stage: "Counseling", count: counseling },
    { stage: "Application", count: application },
    { stage: "Offer", count: offer },
    { stage: "Admission", count: admission },
    { stage: "Enrolled", count: enrolled },
  ].map((s, i, arr) => ({ ...s, conversionFromPrev: i === 0 ? 100 : (arr[i-1].count ? Math.round((s.count/arr[i-1].count)*100) : 0) }));

  // counselor performance
  const byCounselor: Record<string, any> = {};
  const ensure = (name: string) => (byCounselor[name] = byCounselor[name] || { counselor: name, leads:0, applications:0, admissions:0, revenue:0, meetings:0, followUps:0 });
  for (const l of leads) ensure(l.counselor_name || "Unassigned").leads++;
  for (const a of apps) { const c = ensure(a.counselor_name || "Unassigned"); c.applications++; if (a.status === "Admitted") c.admissions++; }
  for (const m of meetings) ensure(m.host_user_id || "Unassigned").meetings++; // host id; UI can map
  // revenue by counselor not directly linked in payments schema; leave 0/real

  // whatsapp
  const wa = {
    conversations: waConvs.length,
    incoming: waMsgs.filter(m=>m.direction==="inbound").length,
    outgoing: waMsgs.filter(m=>m.direction==="outbound").length,
    delivered: waMsgs.filter(m=>m.status==="delivered"||m.status==="read").length,
    read: waMsgs.filter(m=>m.status==="read").length,
    failed: waMsgs.filter(m=>m.status==="failed").length,
    templateDelivery: waMsgs.filter(m=>m.direction==="outbound").length ? Math.round((waMsgs.filter(m=>m.status==="delivered"||m.status==="read").length / Math.max(1,waMsgs.filter(m=>m.direction==="outbound").length))*100) : 0,
  };

  // financial
  const financial = {
    totalCollected: totalRevenue,
    pending: pendingPayments,
    overdue: payments.filter(p => p.status === "Overdue" || (p.status !== "Paid" && p.due_date && String(p.due_date) < nowIso.slice(0,10))).reduce((n,p)=>n+Number(p.amount||0),0),
    refunds: payments.reduce((n,p)=>n+Number(p.refund_amount||0),0),
    monthly: Object.entries(payments.reduce((acc: Record<string,number>, p:any)=>{ const k=String(p.created_at||"").slice(0,7); if(!k) return acc; if(p.status==="Paid") acc[k]=(acc[k]||0)+Number(p.amount||0); return acc; }, {})).sort(([a],[b])=>a.localeCompare(b)).map(([month, amount])=>({month, amount})),
    byFeeType: Object.entries(payments.reduce((acc: Record<string,number>, p:any)=>{ const k=p.fee_type||"Other"; acc[k]=(acc[k]||0)+Number(p.amount||0); return acc; }, {})).map(([name, amount])=>({name, amount})),
    bySource: Object.entries(leads.reduce((acc: Record<string,number>, l:any)=>{ const k=l.source||"Unknown"; acc[k]=(acc[k]||0)+1; return acc; }, {})).map(([name, count])=>({name, count})),
  };

  return Response.json({ data: {
    filters: { preset, from, to, source, counselor, course },
    kpis: { totalLeads, newLeads, contactedLeads, activeStudents, applications, admissions, totalRevenue, pendingPayments, overdueTasks, upcomingMeetings },
    funnel,
    counselors: Object.values(byCounselor).sort((a:any,b:any)=>b.leads-a.leads),
    whatsapp: wa,
    financial,
    leadSources: Object.entries(leads.reduce((acc: Record<string,number>, l:any)=>{ const k=l.source||"Unknown"; acc[k]=(acc[k]||0)+1; return acc; }, {})).map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count),
    leadTrend: Object.entries(leads.reduce((acc: Record<string,number>, l:any)=>{ const k=String(l.created_at||"").slice(0,7); if(k) acc[k]=(acc[k]||0)+1; return acc; }, {})).sort(([a],[b])=>a.localeCompare(b)).map(([month,count])=>({month,count})),
  }});
}
