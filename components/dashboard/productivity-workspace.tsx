"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/lib/auth/auth-context";

type Row = Record<string, any>;
const METRICS = [
  { key: "lead_contacts", label: "Lead contacts" },
  { key: "daily_calls", label: "Daily calls" },
  { key: "follow_ups", label: "Follow-ups" },
  { key: "meetings", label: "Meetings" },
  { key: "applications", label: "Applications" },
  { key: "admissions", label: "Admissions" },
  { key: "revenue", label: "Revenue" },
];
const REQ_TYPES = [
  { key: "discount", label: "Discount" },
  { key: "fee_waiver", label: "Fee waiver" },
  { key: "refund_exception", label: "Refund exception" },
  { key: "document_exception", label: "Document exception" },
  { key: "special_admission", label: "Special admission" },
];

function fmt(v?: string | null) { return v ? new Date(v).toLocaleString() : "—"; }

export function ProductivityWorkspace() {
  useAuth(); // ensure auth context mounted; role/identity come from API response
  const [tab, setTab] = useState<"dashboard"|"log"|"targets"|"approvals"|"comments"|"history">("dashboard");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<any>(null);
  const [logs, setLogs] = useState<Row[]>([]);
  const [targets, setTargets] = useState<Row[]>([]);
  const [approvals, setApprovals] = useState<Row[]>([]);
  const [comments, setComments] = useState<Row[]>([]);
  const [history, setHistory] = useState<Row[]>([]);
  const [members, setMembers] = useState<Row[]>([]);
  const [role, setRole] = useState("member");
  const [scope, setScope] = useState("my");

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = today.slice(0,8) + "01";
  const monthEnd = new Date(new Date(monthStart).getFullYear(), new Date(monthStart).getMonth()+1, 0).toISOString().slice(0,10);

  const [logForm, setLogForm] = useState<any>({ logDate: today, callsMade: 0, leadsContacted: 0, followUpsCompleted: 0, meetingsConducted: 0, documentsVerified: 0, applicationsProcessed: 0, admissionsConverted: 0, otherActivities: "", notes: "" });
  const [targetForm, setTargetForm] = useState<any>({ userId: "", periodType: "monthly", periodStart: monthStart, periodEnd: monthEnd, metric: "lead_contacts", targetValue: 0 });
  const [approvalForm, setApprovalForm] = useState<any>({ requestType: "discount", title: "", description: "", amount: "", leadId: "", studentId: "", applicationId: "" });
  const [commentForm, setCommentForm] = useState<any>({ entityType: "lead", entityId: "", comment: "" });
  const [commentLookup, setCommentLookup] = useState({ entityType: "lead", entityId: "" });

  const isAdmin = role === "owner" || role === "admin";

  async function load() {
    setLoading(true);
    try {
      const [sRes, lRes, tRes, aRes, hRes, mRes] = await Promise.all([
        fetch(`/api/productivity/summary?scope=${isAdmin ? scope : "my"}`, { cache: "no-store" }),
        fetch(`/api/productivity/work-logs?scope=${isAdmin && scope==="team" ? "team" : "my"}`, { cache: "no-store" }),
        fetch(`/api/productivity/targets`, { cache: "no-store" }),
        fetch(`/api/productivity/approvals`, { cache: "no-store" }),
        fetch(`/api/productivity/history`, { cache: "no-store" }),
        fetch("/api/whatsapp/members", { cache: "no-store" }).catch(()=>null),
      ]);
      const s = await sRes.json(); if (!sRes.ok) throw new Error(s.error || "Failed to load summary");
      const l = await lRes.json(); const t = await tRes.json(); const a = await aRes.json(); const h = await hRes.json();
      setSummary(s.data ?? null); setRole(s.role ?? "member");
      setLogs(l.data ?? []); setTargets(t.data ?? []); setApprovals(a.data ?? []); setHistory(h.data ?? []);
      if (mRes?.ok) { const md = await mRes.json(); setMembers(md.data ?? []); }
    } catch (e:any) { toast.error(e.message); } finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- load on scope change
  useEffect(() => { void load(); }, [scope]);

  async function saveLog() {
    setBusy(true);
    try {
      const res = await fetch("/api/productivity/work-logs", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(logForm) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || "Failed to save work log");
      toast.success("Work log saved"); await load();
    } catch(e:any){ toast.error(e.message); } finally { setBusy(false); }
  }
  async function saveTarget() {
    setBusy(true);
    try {
      const payload = { ...targetForm, userId: targetForm.userId || null, targetValue: Number(targetForm.targetValue||0) };
      const res = await fetch("/api/productivity/targets", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(payload) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || "Failed to save target");
      toast.success("Target saved"); await load();
    } catch(e:any){ toast.error(e.message); } finally { setBusy(false); }
  }
  async function submitApproval() {
    setBusy(true);
    try {
      const res = await fetch("/api/productivity/approvals", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ ...approvalForm, amount: approvalForm.amount===""?null:Number(approvalForm.amount), leadId: approvalForm.leadId||null, studentId: approvalForm.studentId||null, applicationId: approvalForm.applicationId||null }) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || "Failed to submit request");
      toast.success("Approval request submitted"); setApprovalForm((s:any)=>({...s,title:"",description:"",amount:""})); await load();
    } catch(e:any){ toast.error(e.message); } finally { setBusy(false); }
  }
  async function decideApproval(id: string, status: "approved"|"rejected") {
    const comment = window.prompt(`${status === "approved" ? "Approval" : "Rejection"} comment (optional):`) || "";
    const res = await fetch(`/api/productivity/approvals/${id}`, { method:"PATCH", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ status, comment }) });
    const d = await res.json(); if (!res.ok) { toast.error(d.error || "Failed"); return; }
    toast.success(`Request ${status}`); await load();
  }
  async function loadComments() {
    if (!commentLookup.entityId.trim()) { toast.error("Enter entity ID"); return; }
    const res = await fetch(`/api/productivity/comments?entityType=${encodeURIComponent(commentLookup.entityType)}&entityId=${encodeURIComponent(commentLookup.entityId)}`);
    const d = await res.json(); if (!res.ok) { toast.error(d.error || "Failed"); return; }
    setComments(d.data ?? []);
  }
  async function addComment() {
    setBusy(true);
    try {
      const res = await fetch("/api/productivity/comments", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(commentForm) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || "Failed to add comment");
      toast.success("Comment added"); setCommentForm((s:any)=>({...s,comment:""})); setCommentLookup({ entityType: commentForm.entityType, entityId: commentForm.entityId }); await loadComments();
    } catch(e:any){ toast.error(e.message);} finally { setBusy(false); }
  }

  const memberName = (id?: string|null) => members.find((m:any)=>m.id===id)?.name || members.find((m:any)=>m.id===id)?.email || (id ? String(id).slice(0,8) : "Team / All");
  const metricLabel = (k:string) => METRICS.find(m=>m.key===k)?.label || k;

  const kpis = summary ? [
    { label: "Calls today", value: summary.today?.callsMade ?? 0 },
    { label: "Leads contacted today", value: summary.today?.leadsContacted ?? 0 },
    { label: "Pending work", value: summary.pendingWork ?? 0 },
    { label: "Overdue tasks", value: summary.overdueTasks ?? 0 },
    { label: "Completed tasks", value: summary.completedTasks ?? 0 },
    { label: "Pending approvals", value: summary.pendingApprovals ?? 0 },
  ] : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">Team</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Productivity</h1>
          <p className="mt-1 text-sm text-slate-500">Work logs, targets, approvals and team performance.</p>
        </div>
        <div className="flex gap-2">
          {isAdmin && <Select value={scope} onValueChange={(v)=>setScope(v ?? "my")}><SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="my">My view</SelectItem><SelectItem value="team">Team view</SelectItem></SelectContent></Select>}
          <Button variant="outline" onClick={()=>void load()}>Refresh</Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(["dashboard","log","targets","approvals","comments","history"] as const).map(t => (
          <Button key={t} size="sm" variant={tab===t?"default":"outline"} onClick={()=>setTab(t)}>{t[0].toUpperCase()+t.slice(1)}</Button>
        ))}
      </div>

      {loading ? <Card><CardContent className="p-8 text-center text-sm text-slate-500">Loading...</CardContent></Card> : tab === "dashboard" ? (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">{kpis.map(k => <Card key={k.label}><CardContent className="p-4"><p className="text-xs text-slate-500">{k.label}</p><p className="text-2xl font-semibold">{k.value}</p></CardContent></Card>)}</div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card><CardHeader><CardTitle className="text-base">Team performance (this month)</CardTitle></CardHeader><CardContent className="grid grid-cols-2 gap-3 text-sm">
              {Object.entries(summary?.teamPerformance ?? {}).map(([k,v]) => <div key={k} className="rounded-lg border p-3"><p className="text-slate-500">{metricLabel(k.replace(/([A-Z])/g,'_$1').toLowerCase().replace('calls_made','daily_calls').replace('leads_contacted','lead_contacts').replace('follow_ups_completed','follow_ups').replace('meetings_conducted','meetings').replace('applications_processed','applications').replace('admissions_converted','admissions')) || k}</p><p className="text-lg font-semibold">{String(v)}</p></div>)}
            </CardContent></Card>
            <Card><CardHeader><CardTitle className="text-base">Target progress</CardTitle></CardHeader><CardContent className="space-y-3">
              {(summary?.targetProgress ?? []).length === 0 ? <p className="text-sm text-slate-500">No targets set for the current period.</p> : (summary.targetProgress ?? []).map((t:any) => (
                <div key={t.id} className="space-y-1">
                  <div className="flex items-center justify-between text-sm"><span>{metricLabel(t.metric)} <span className="text-slate-400">({memberName(t.user_id)})</span></span><span className="font-medium">{t.actual} / {Number(t.target_value)}</span></div>
                  <div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-primary" style={{width:`${Math.min(100,t.progressPct||0)}%`}} /></div>
                  <p className="text-[11px] text-slate-500">{t.progressPct}%</p>
                </div>
              ))}
            </CardContent></Card>
          </div>
        </div>
      ) : tab === "log" ? (
        <div className="grid gap-4 lg:grid-cols-[420px_1fr]">
          <Card><CardHeader><CardTitle className="text-base">Daily work log</CardTitle></CardHeader><CardContent className="space-y-3">
            <div className="space-y-1.5"><Label>Date</Label><Input type="date" value={logForm.logDate} onChange={(e)=>setLogForm((s:any)=>({...s,logDate:e.target.value}))} /></div>
            <div className="grid grid-cols-2 gap-2">
              {[["callsMade","Calls made"],["leadsContacted","Leads contacted"],["followUpsCompleted","Follow-ups completed"],["meetingsConducted","Meetings conducted"],["documentsVerified","Documents verified"],["applicationsProcessed","Applications processed"],["admissionsConverted","Admissions converted"]].map(([k,label])=> (
                <div key={k} className="space-y-1.5"><Label>{label}</Label><Input type="number" min={0} value={logForm[k]} onChange={(e)=>setLogForm((s:any)=>({...s,[k]:Number(e.target.value||0)}))} /></div>
              ))}
            </div>
            <div className="space-y-1.5"><Label>Other activities</Label><Input value={logForm.otherActivities} onChange={(e)=>setLogForm((s:any)=>({...s,otherActivities:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Notes</Label><textarea className="min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm" value={logForm.notes} onChange={(e:any)=>setLogForm((s:any)=>({...s,notes:e.target.value}))} /></div>
            <Button className="w-full" onClick={()=>void saveLog()} disabled={busy}>{busy?"Saving...":"Save work log"}</Button>
            <p className="text-xs text-slate-500">You can only save your own work log.</p>
          </CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Recent work logs</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0"><Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>User</TableHead><TableHead>Calls</TableHead><TableHead>Leads</TableHead><TableHead>Follow-ups</TableHead><TableHead>Meetings</TableHead><TableHead>Apps</TableHead><TableHead>Admissions</TableHead></TableRow></TableHeader>
            <TableBody>{logs.length===0 ? <TableRow><TableCell colSpan={8} className="py-8 text-center text-slate-500">No logs.</TableCell></TableRow> : logs.map((l:any)=>(<TableRow key={l.id}><TableCell>{l.log_date}</TableCell><TableCell>{memberName(l.user_id)}</TableCell><TableCell>{l.calls_made}</TableCell><TableCell>{l.leads_contacted}</TableCell><TableCell>{l.follow_ups_completed}</TableCell><TableCell>{l.meetings_conducted}</TableCell><TableCell>{l.applications_processed}</TableCell><TableCell>{l.admissions_converted}</TableCell></TableRow>))}</TableBody>
          </Table></CardContent></Card>
        </div>
      ) : tab === "targets" ? (
        <div className="grid gap-4 lg:grid-cols-[420px_1fr]">
          <Card><CardHeader><CardTitle className="text-base">Set target {isAdmin ? "" : "(admin only)"}</CardTitle></CardHeader><CardContent className="space-y-3">
            <div className="space-y-1.5"><Label>Employee (blank = team)</Label><Select value={targetForm.userId || "team"} onValueChange={(v)=>setTargetForm((s:any)=>({...s,userId:v==="team"?"":v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="team">Team target</SelectItem>{members.map((m:any)=><SelectItem key={m.id} value={m.id}>{m.name || m.email}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Period type</Label><Select value={targetForm.periodType} onValueChange={(v)=>setTargetForm((s:any)=>({...s,periodType:v??"monthly"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="daily">Daily</SelectItem><SelectItem value="monthly">Monthly</SelectItem></SelectContent></Select></div>
            <div className="grid grid-cols-2 gap-2"><div className="space-y-1.5"><Label>Period start</Label><Input type="date" value={targetForm.periodStart} onChange={(e)=>setTargetForm((s:any)=>({...s,periodStart:e.target.value}))} /></div><div className="space-y-1.5"><Label>Period end</Label><Input type="date" value={targetForm.periodEnd} onChange={(e)=>setTargetForm((s:any)=>({...s,periodEnd:e.target.value}))} /></div></div>
            <div className="space-y-1.5"><Label>Metric</Label><Select value={targetForm.metric} onValueChange={(v)=>setTargetForm((s:any)=>({...s,metric:v??"lead_contacts"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{METRICS.map(m=><SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Target value</Label><Input type="number" min={0} value={targetForm.targetValue} onChange={(e)=>setTargetForm((s:any)=>({...s,targetValue:Number(e.target.value||0)}))} /></div>
            <Button className="w-full" onClick={()=>void saveTarget()} disabled={busy || !isAdmin}>{busy?"Saving...":"Save target"}</Button>
          </CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Targets</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0"><Table>
            <TableHeader><TableRow><TableHead>Employee</TableHead><TableHead>Period</TableHead><TableHead>Metric</TableHead><TableHead>Target</TableHead></TableRow></TableHeader>
            <TableBody>{targets.length===0 ? <TableRow><TableCell colSpan={4} className="py-8 text-center text-slate-500">No targets.</TableCell></TableRow> : targets.map((t:any)=>(<TableRow key={t.id}><TableCell>{memberName(t.user_id)}</TableCell><TableCell>{t.period_start} → {t.period_end}</TableCell><TableCell>{metricLabel(t.metric)}</TableCell><TableCell>{Number(t.target_value)}</TableCell></TableRow>))}</TableBody>
          </Table></CardContent></Card>
        </div>
      ) : tab === "approvals" ? (
        <div className="grid gap-4 lg:grid-cols-[420px_1fr]">
          <Card><CardHeader><CardTitle className="text-base">New approval request</CardTitle></CardHeader><CardContent className="space-y-3">
            <div className="space-y-1.5"><Label>Type</Label><Select value={approvalForm.requestType} onValueChange={(v)=>setApprovalForm((s:any)=>({...s,requestType:v??"discount"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{REQ_TYPES.map(t=><SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Title</Label><Input value={approvalForm.title} onChange={(e)=>setApprovalForm((s:any)=>({...s,title:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Amount (optional)</Label><Input type="number" value={approvalForm.amount} onChange={(e)=>setApprovalForm((s:any)=>({...s,amount:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Description</Label><textarea className="min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm" value={approvalForm.description} onChange={(e:any)=>setApprovalForm((s:any)=>({...s,description:e.target.value}))} /></div>
            <div className="grid grid-cols-1 gap-2"><Input placeholder="Lead ID (optional)" value={approvalForm.leadId} onChange={(e)=>setApprovalForm((s:any)=>({...s,leadId:e.target.value}))} /><Input placeholder="Student ID (optional)" value={approvalForm.studentId} onChange={(e)=>setApprovalForm((s:any)=>({...s,studentId:e.target.value}))} /><Input placeholder="Application ID (optional)" value={approvalForm.applicationId} onChange={(e)=>setApprovalForm((s:any)=>({...s,applicationId:e.target.value}))} /></div>
            <Button className="w-full" onClick={()=>void submitApproval()} disabled={busy || !approvalForm.title.trim()}>{busy?"Submitting...":"Submit request"}</Button>
          </CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Approval queue</CardTitle></CardHeader><CardContent className="space-y-3">
            {approvals.length===0 ? <p className="text-sm text-slate-500">No requests.</p> : approvals.map((a:any)=>(
              <div key={a.id} className="rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2"><div><p className="font-medium text-sm">{a.title}</p><p className="text-xs text-slate-500">{metricLabel(a.request_type) || a.request_type} · by {memberName(a.requested_by)} · {fmt(a.created_at)}</p></div><Badge variant={a.status==="approved"?"default":a.status==="rejected"?"destructive":"outline"}>{a.status}</Badge></div>
                {a.description && <p className="mt-2 text-sm text-slate-600">{a.description}</p>}
                {a.amount != null && <p className="mt-1 text-xs text-slate-500">Amount: {Number(a.amount)}</p>}
                {a.decision_comment && <p className="mt-1 text-xs text-slate-500">Decision: {a.decision_comment}</p>}
                {isAdmin && a.status === "pending" && <div className="mt-3 flex gap-2"><Button size="sm" onClick={()=>void decideApproval(a.id,"approved")}>Approve</Button><Button size="sm" variant="outline" onClick={()=>void decideApproval(a.id,"rejected")}>Reject</Button></div>}
              </div>
            ))}
          </CardContent></Card>
        </div>
      ) : tab === "comments" ? (
        <div className="grid gap-4 lg:grid-cols-[420px_1fr]">
          <Card><CardHeader><CardTitle className="text-base">Add internal comment</CardTitle></CardHeader><CardContent className="space-y-3">
            <div className="space-y-1.5"><Label>Entity type</Label><Select value={commentForm.entityType} onValueChange={(v)=>setCommentForm((s:any)=>({...s,entityType:v??"lead"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="lead">Lead</SelectItem><SelectItem value="student">Student</SelectItem><SelectItem value="application">Application</SelectItem></SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Entity ID</Label><Input value={commentForm.entityId} onChange={(e)=>setCommentForm((s:any)=>({...s,entityId:e.target.value}))} placeholder="UUID" /></div>
            <div className="space-y-1.5"><Label>Comment</Label><textarea className="min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm" value={commentForm.comment} onChange={(e:any)=>setCommentForm((s:any)=>({...s,comment:e.target.value}))} /></div>
            <Button className="w-full" onClick={()=>void addComment()} disabled={busy || !commentForm.entityId.trim() || !commentForm.comment.trim()}>Add comment</Button>
          </CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Comments</CardTitle></CardHeader><CardContent className="space-y-3">
            <div className="flex gap-2"><Select value={commentLookup.entityType} onValueChange={(v)=>setCommentLookup((s)=>({...s,entityType:v??"lead"}))}><SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="lead">Lead</SelectItem><SelectItem value="student">Student</SelectItem><SelectItem value="application">Application</SelectItem></SelectContent></Select><Input placeholder="Entity ID" value={commentLookup.entityId} onChange={(e)=>setCommentLookup((s)=>({...s,entityId:e.target.value}))} /><Button variant="outline" onClick={()=>void loadComments()}>Load</Button></div>
            {comments.length===0 ? <p className="text-sm text-slate-500">No comments loaded.</p> : comments.map((c:any)=>(<div key={c.id} className="rounded-lg border p-3"><p className="text-sm">{c.comment}</p><p className="mt-1 text-xs text-slate-500">{memberName(c.user_id)} · {fmt(c.created_at)}</p></div>))}
          </CardContent></Card>
        </div>
      ) : (
        <Card><CardHeader><CardTitle className="text-base">Activity history</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0"><Table>
          <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Actor</TableHead><TableHead>Entity</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
          <TableBody>{history.length===0 ? <TableRow><TableCell colSpan={4} className="py-8 text-center text-slate-500">No activity yet.</TableCell></TableRow> : history.map((h:any)=>(<TableRow key={h.id}><TableCell>{fmt(h.created_at)}</TableCell><TableCell>{memberName(h.actor_id)}</TableCell><TableCell>{h.entity_type}{h.entity_id?` · ${String(h.entity_id).slice(0,8)}`:""}</TableCell><TableCell>{h.action}</TableCell></TableRow>))}</TableBody>
        </Table></CardContent></Card>
      )}
    </div>
  );
}
