"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Clock, Download, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/lib/auth/auth-context";

type Meeting = Record<string, any>;
const STATUSES = ["scheduled","completed","no_show","cancelled","rescheduled"] as const;
const MODES = ["Call","WhatsApp","Office","Google Meet","Video","Other"] as const;
const statusLabel: Record<string,string> = { scheduled:"Scheduled", completed:"Completed", no_show:"No-show", cancelled:"Cancelled", rescheduled:"Rescheduled" };
function fmt(v?: string|null){ return v ? new Date(v).toLocaleString() : "—"; }
function ymd(d: Date){ return d.toISOString().slice(0,10); }
function startOfWeek(d: Date){ const x=new Date(d); const day=x.getDay(); x.setDate(x.getDate()-day); x.setHours(0,0,0,0); return x; }
function addDays(d: Date, n:number){ const x=new Date(d); x.setDate(x.getDate()+n); return x; }

export function MeetingsWorkspace() {
  const { user } = useAuth();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [members, setMembers] = useState<Meeting[]>([]);
  const [availability, setAvailability] = useState<Meeting[]>([]);
  const [report, setReport] = useState<any>(null);
  const [role, setRole] = useState("member");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"calendar"|"list"|"availability"|"reports">("calendar");
  const [view, setView] = useState<"day"|"week"|"month">("week");
  const [cursor, setCursor] = useState(new Date());
  const [scope, setScope] = useState("my");
  const [statusFilter, setStatusFilter] = useState("all");
  const [hostFilter, setHostFilter] = useState("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Meeting | null>(null);
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ title:"", description:"", startAt:"", endAt:"", meetingType:"Counseling", hostUserId:"", leadId:"", studentId:"", mode:"Call", location:"", meetingUrl:"", reminderMinutes:30, status:"scheduled", summary:"", discussionNotes:"", outcome:"", nextAction:"", followUpDate:"" });
  const [availForm, setAvailForm] = useState({ weekday: "1", startTime: "09:00", endTime: "17:00" });

  const isAdmin = role === "owner" || role === "admin";
  const range = useMemo(() => {
    if (view === "day") { const s=new Date(cursor); s.setHours(0,0,0,0); const e=new Date(s); e.setDate(e.getDate()+1); return { from: s.toISOString(), to: e.toISOString() }; }
    if (view === "week") { const s=startOfWeek(cursor); const e=addDays(s,7); return { from: s.toISOString(), to: e.toISOString() }; }
    const s=new Date(cursor.getFullYear(), cursor.getMonth(), 1); const e=new Date(cursor.getFullYear(), cursor.getMonth()+1, 1); return { from:s.toISOString(), to:e.toISOString() };
  }, [view, cursor]);

  async function load() {
    setLoading(true);
    try {
      const p = new URLSearchParams({ scope, from: range.from, to: range.to });
      if (statusFilter !== "all") p.set("status", statusFilter);
      if (hostFilter !== "all" && isAdmin) p.set("host", hostFilter);
      if (q) p.set("q", q);
      const [mRes, memRes, repRes, avRes] = await Promise.all([
        fetch(`/api/meetings?${p.toString()}`, { cache: "no-store" }),
        fetch("/api/whatsapp/members", { cache: "no-store" }).catch(()=>null),
        fetch(`/api/meetings?report=summary&from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`, { cache: "no-store" }),
        fetch("/api/meetings/availability", { cache: "no-store" }).catch(()=>null),
      ]);
      const m = await mRes.json(); if (!mRes.ok) throw new Error(m.error || "Failed to load meetings");
      setMeetings(m.data ?? []); setRole(m.role ?? "member");
      if (memRes?.ok) { const d = await memRes.json(); setMembers(d.data ?? []); }
      if (repRes.ok) { const d = await repRes.json(); setReport(d.data ?? null); }
      if (avRes?.ok) { const d = await avRes.json(); setAvailability(d.data ?? []); }
    } catch (e: any) { toast.error(e.message); } finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- load on filter change
  useEffect(() => { void load(); }, [scope, statusFilter, hostFilter, view, cursor]);

  function openCreate(slot?: Date) {
    const start = slot ? new Date(slot) : new Date(); start.setMinutes(0,0,0);
    const end = new Date(start); end.setHours(end.getHours()+1);
    const toLocal = (d:Date) => new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
    setEditing(null); setConflicts([]);
    setForm({ title:"", description:"", startAt: toLocal(start), endAt: toLocal(end), meetingType:"Counseling", hostUserId: user?.id ?? "", leadId:"", studentId:"", mode:"Call", location:"", meetingUrl:"", reminderMinutes:30, status:"scheduled", summary:"", discussionNotes:"", outcome:"", nextAction:"", followUpDate:"" });
    setOpen(true);
  }
  function openEdit(m: Meeting) {
    const toLocal = (v:string) => { const d=new Date(v); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16); };
    setEditing(m); setConflicts([]);
    setForm({ title:m.title||"", description:m.description||"", startAt: toLocal(m.start_at), endAt: toLocal(m.end_at), meetingType:m.meeting_type||"Counseling", hostUserId:m.host_user_id||"", leadId:m.lead_id||"", studentId:m.student_id||"", mode:m.mode||"Call", location:m.location||"", meetingUrl:m.meeting_url||"", reminderMinutes:m.reminder_minutes??30, status:m.status||"scheduled", summary:m.summary||"", discussionNotes:m.discussion_notes||"", outcome:m.outcome||"", nextAction:m.next_action||"", followUpDate:m.follow_up_date||"" });
    setOpen(true);
  }

  async function save(force=false) {
    setBusy(true);
    try {
      const payload = { ...form, startAt: form.startAt ? new Date(form.startAt).toISOString() : null, endAt: form.endAt ? new Date(form.endAt).toISOString() : null, leadId: form.leadId||null, studentId: form.studentId||null, hostUserId: form.hostUserId||null, followUpDate: form.followUpDate||null, force };
      const res = await fetch(editing ? `/api/meetings/${editing.id}` : "/api/meetings", { method: editing ? "PATCH" : "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(payload) });
      const data = await res.json();
      if (res.status === 409 && data.conflicts) { setConflicts(data.conflicts); toast.error(data.error || "Conflict detected"); return; }
      if (!res.ok) throw new Error(data.error || "Save failed");
      toast.success(editing ? "Meeting updated" : "Meeting scheduled"); setOpen(false); await load();
    } catch (e:any) { toast.error(e.message); } finally { setBusy(false); }
  }

  async function removeMeeting(id: string) {
    if (!confirm("Delete this meeting?")) return;
    const res = await fetch(`/api/meetings/${id}`, { method:"DELETE" }); const d = await res.json();
    if (!res.ok) { toast.error(d.error || "Delete failed"); return; }
    toast.success("Meeting deleted"); setOpen(false); await load();
  }

  async function createFollowUp() {
    if (!editing) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/meetings/${editing.id}`, { method:"PATCH", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ action:"create_follow_up_task", title: `Follow-up: ${form.title}`, description: form.nextAction || form.summary || undefined, dueAt: form.followUpDate ? `${form.followUpDate}T09:00:00.000Z` : null }) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || "Failed");
      toast.success("Follow-up task created"); 
    } catch(e:any){ toast.error(e.message); } finally { setBusy(false); }
  }

  async function addAvailability() {
    try {
      const res = await fetch("/api/meetings/availability", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ weekday: Number(availForm.weekday), startTime: availForm.startTime, endTime: availForm.endTime, userId: isAdmin ? (form.hostUserId || user?.id) : user?.id }) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || "Failed"); toast.success("Availability added"); await load();
    } catch(e:any){ toast.error(e.message); }
  }
  async function deleteAvailability(id: string) {
    const res = await fetch(`/api/meetings/availability?id=${encodeURIComponent(id)}`, { method:"DELETE" }); if (res.ok) { toast.success("Removed"); await load(); }
  }

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return meetings.filter((m) => !term || String(m.title||"").toLowerCase().includes(term) || String(m.description||"").toLowerCase().includes(term));
  }, [meetings, q]);

  const days = useMemo(() => {
    if (view === "day") return [new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate())];
    if (view === "week") { const s=startOfWeek(cursor); return Array.from({length:7}, (_,i)=>addDays(s,i)); }
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1); const start = startOfWeek(first);
    return Array.from({length:42}, (_,i)=>addDays(start,i));
  }, [view, cursor]);

  function meetingsForDay(day: Date) {
    const key = ymd(day);
    return filtered.filter((m) => String(m.start_at).slice(0,10) === key || String(m.meeting_date) === key);
  }

  function moveCursor(dir:number) {
    const d = new Date(cursor);
    if (view === "day") d.setDate(d.getDate()+dir);
    else if (view === "week") d.setDate(d.getDate() + dir*7);
    else d.setMonth(d.getMonth()+dir);
    setCursor(d);
  }

  const memberName = (id?: string|null) => members.find((m:any)=>m.id===id)?.name || members.find((m:any)=>m.id===id)?.email || (id ? id.slice(0,8) : "—");

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">Team</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Meetings</h1>
          <p className="mt-1 text-sm text-slate-500">Schedule appointments, track outcomes, and avoid conflicts.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => window.open(`/api/meetings?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}&format=csv&scope=${scope}`, "_blank")}><Download className="mr-2 h-4 w-4" />CSV</Button>
          <Button onClick={() => openCreate()}><Plus className="mr-2 h-4 w-4" />New meeting</Button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-5">
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">Total</p><p className="text-2xl font-semibold">{report?.total ?? 0}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">Completed</p><p className="text-2xl font-semibold">{report?.completed ?? 0}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">No-show</p><p className="text-2xl font-semibold">{report?.noShow ?? 0}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">No-show rate</p><p className="text-2xl font-semibold">{report?.noShowRate ?? 0}%</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">Scheduled</p><p className="text-2xl font-semibold">{report?.scheduled ?? 0}</p></CardContent></Card>
      </div>

      <div className="flex flex-wrap gap-2">
        {(["calendar","list","availability","reports"] as const).map((t) => (
          <Button key={t} variant={tab===t?"default":"outline"} size="sm" onClick={()=>setTab(t)}>{t[0].toUpperCase()+t.slice(1)}</Button>
        ))}
      </div>

      {tab === "calendar" && <div className="space-y-3">
          <Card><CardContent className="flex flex-wrap items-center gap-2 p-4">
            <Button variant="outline" size="sm" onClick={()=>moveCursor(-1)}><ChevronLeft className="h-4 w-4" /></Button>
            <Button variant="outline" size="sm" onClick={()=>setCursor(new Date())}>Today</Button>
            <Button variant="outline" size="sm" onClick={()=>moveCursor(1)}><ChevronRight className="h-4 w-4" /></Button>
            <div className="px-2 text-sm font-medium">{view === "month" ? cursor.toLocaleString(undefined,{month:"long",year:"numeric"}) : view === "week" ? `Week of ${startOfWeek(cursor).toLocaleDateString()}` : cursor.toLocaleDateString()}</div>
            <div className="ml-auto flex flex-wrap gap-2">
              <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input className="pl-8 w-[180px]" placeholder="Search..." value={q} onChange={(e)=>setQ(e.target.value)} /></div>
              <Select value={view} onValueChange={(v)=>setView((v as any) ?? "week")}><SelectTrigger className="w-[120px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="day">Day</SelectItem><SelectItem value="week">Week</SelectItem><SelectItem value="month">Month</SelectItem></SelectContent></Select>
              <Select value={scope} onValueChange={(v)=>setScope(v ?? "my")}><SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="my">My calendar</SelectItem>{isAdmin && <SelectItem value="team">All team</SelectItem>}</SelectContent></Select>
              <Select value={statusFilter} onValueChange={(v)=>setStatusFilter(v ?? "all")}><SelectTrigger className="w-[140px]"><SelectValue placeholder="Status" /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{STATUSES.map(s=><SelectItem key={s} value={s}>{statusLabel[s]}</SelectItem>)}</SelectContent></Select>
              {isAdmin && <Select value={hostFilter} onValueChange={(v)=>setHostFilter(v ?? "all")}><SelectTrigger className="w-[170px]"><SelectValue placeholder="Counselor" /></SelectTrigger><SelectContent><SelectItem value="all">All counselors</SelectItem>{members.map((m:any)=><SelectItem key={m.id} value={m.id}>{m.name || m.email}</SelectItem>)}</SelectContent></Select>}
            </div>
          </CardContent></Card>

          {loading ? <Card><CardContent className="p-8 text-center text-sm text-slate-500">Loading meetings...</CardContent></Card> : (
            <div className={view === "month" ? "grid grid-cols-7 gap-2" : view === "week" ? "grid grid-cols-1 gap-2 md:grid-cols-7" : "grid grid-cols-1 gap-2"}>
              {days.map((day) => {
                const items = meetingsForDay(day);
                const inMonth = day.getMonth() === cursor.getMonth();
                return (
                  <div key={day.toISOString()} className={`min-h-[140px] rounded-xl border p-2 ${view==="month" && !inMonth ? "bg-slate-50/50 opacity-60" : "bg-white"}`}>
                    <div className="mb-2 flex items-center justify-between">
                      <button className="text-xs font-semibold text-slate-700 hover:text-primary" onClick={()=>openCreate(day)}>{day.toLocaleDateString(undefined,{weekday:"short", month: view==="day"?"long":undefined, day:"numeric"})}</button>
                      <span className="text-[10px] text-slate-400">{items.length}</span>
                    </div>
                    <div className="space-y-1.5">
                      {items.map((m) => (
                        <button key={m.id} onClick={()=>openEdit(m)} className="w-full rounded-md border bg-slate-50 px-2 py-1.5 text-left hover:border-primary/40">
                          <div className="flex items-center justify-between gap-1"><span className="truncate text-[11px] font-medium text-slate-900">{m.title}</span><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${m.status==="completed"?"bg-emerald-500":m.status==="no_show"?"bg-rose-500":m.status==="cancelled"?"bg-slate-400":"bg-blue-500"}`} /></div>
                          <div className="mt-0.5 text-[10px] text-slate-500">{new Date(m.start_at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})} · {m.mode}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
      </div>}

      {tab === "list" && (
          <Card><CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Meeting</TableHead><TableHead>When</TableHead><TableHead>Counselor</TableHead><TableHead>Mode</TableHead><TableHead>Status</TableHead><TableHead></TableHead></TableRow></TableHeader>
              <TableBody>
                {filtered.length===0 ? <TableRow><TableCell colSpan={6} className="py-8 text-center text-slate-500">No meetings found.</TableCell></TableRow> : filtered.map((m)=>(
                  <TableRow key={m.id} className="cursor-pointer" onClick={()=>openEdit(m)}>
                    <TableCell><div className="font-medium">{m.title}</div><div className="text-xs text-slate-500">{m.meeting_type}</div></TableCell>
                    <TableCell>{fmt(m.start_at)}</TableCell>
                    <TableCell>{memberName(m.host_user_id)}</TableCell>
                    <TableCell>{m.mode}</TableCell>
                    <TableCell><Badge variant="outline">{statusLabel[m.status]||m.status}</Badge></TableCell>
                    <TableCell><Button size="sm" variant="ghost" onClick={(e)=>{e.stopPropagation(); void removeMeeting(m.id);}}><Trash2 className="h-4 w-4 text-rose-500" /></Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent></Card>
      )}

      {tab === "availability" && (
          <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
            <Card><CardHeader><CardTitle className="text-base">Add availability</CardTitle></CardHeader><CardContent className="space-y-3">
              <div className="space-y-1.5"><Label>Weekday</Label><Select value={availForm.weekday} onValueChange={(v)=>setAvailForm(s=>({...s,weekday:v??"1"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].map((d,i)=><SelectItem key={i} value={String(i)}>{d}</SelectItem>)}</SelectContent></Select></div>
              <div className="grid grid-cols-2 gap-2"><div className="space-y-1.5"><Label>Start</Label><Input type="time" value={availForm.startTime} onChange={(e)=>setAvailForm(s=>({...s,startTime:e.target.value}))} /></div><div className="space-y-1.5"><Label>End</Label><Input type="time" value={availForm.endTime} onChange={(e)=>setAvailForm(s=>({...s,endTime:e.target.value}))} /></div></div>
              <Button onClick={addAvailability} className="w-full">Save availability</Button>
              <p className="text-xs text-slate-500">Bookings outside configured hours are blocked.</p>
            </CardContent></Card>
            <Card><CardHeader><CardTitle className="text-base">Counselor availability</CardTitle></CardHeader><CardContent className="space-y-2">
              {availability.length===0 ? <p className="text-sm text-slate-500">No availability configured.</p> : availability.map((a:any)=>(
                <div key={a.id} className="flex items-center justify-between rounded-lg border p-3 text-sm">
                  <div><span className="font-medium">{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][a.weekday]}</span> <span className="text-slate-500">{String(a.start_time).slice(0,5)} - {String(a.end_time).slice(0,5)}</span> <span className="text-xs text-slate-400">· {memberName(a.user_id)}</span></div>
                  <Button size="sm" variant="ghost" onClick={()=>void deleteAvailability(a.id)}><Trash2 className="h-4 w-4 text-rose-500" /></Button>
                </div>
              ))}
            </CardContent></Card>
          </div>
      )}

      {tab === "reports" && (
          <Card><CardHeader><CardTitle className="text-base">Counselor-wise meetings</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0">
            <Table><TableHeader><TableRow><TableHead>Counselor</TableHead><TableHead>Total</TableHead><TableHead>Completed</TableHead><TableHead>No-show</TableHead><TableHead>Conversion after meetings</TableHead></TableRow></TableHeader>
              <TableBody>
                {Object.entries(report?.byHost ?? {}).length===0 ? <TableRow><TableCell colSpan={5} className="py-8 text-center text-slate-500">No data.</TableCell></TableRow> : Object.entries(report?.byHost ?? {}).map(([id, v]: any) => (
                  <TableRow key={id}><TableCell>{memberName(id==="unassigned"?null:id)}</TableCell><TableCell>{v.total}</TableCell><TableCell>{v.completed}</TableCell><TableCell>{v.no_show}</TableCell><TableCell>{v.completed ? `${Math.round((v.completed/v.total)*100)}% completed` : "—"}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent></Card>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Meeting details" : "Schedule meeting"}</DialogTitle></DialogHeader>
          {conflicts.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-medium">Scheduling conflict</p><ul className="mt-1 list-disc pl-5">{conflicts.map((c:any)=><li key={c.id}>{c.title} ({fmt(c.start_at)} - {fmt(c.end_at)})</li>)}</ul><p className="mt-2 text-xs">You can adjust the time or save with force.</p></div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2"><Label>Title *</Label><Input value={form.title} onChange={(e)=>setForm((s:any)=>({...s,title:e.target.value}))} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Description</Label><Input value={form.description} onChange={(e)=>setForm((s:any)=>({...s,description:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Start</Label><Input type="datetime-local" value={form.startAt} onChange={(e)=>setForm((s:any)=>({...s,startAt:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>End</Label><Input type="datetime-local" value={form.endAt} onChange={(e)=>setForm((s:any)=>({...s,endAt:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Meeting type</Label><Input value={form.meetingType} onChange={(e)=>setForm((s:any)=>({...s,meetingType:e.target.value}))} placeholder="Counseling / Follow-up / Demo" /></div>
            <div className="space-y-1.5"><Label>Mode</Label><Select value={form.mode} onValueChange={(v)=>setForm((s:any)=>({...s,mode:v??"Call"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{MODES.map(m=><SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Assigned counselor</Label><Select value={form.hostUserId || "none"} onValueChange={(v)=>setForm((s:any)=>({...s,hostUserId:v==="none"?"":v}))}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent><SelectItem value="none">Unassigned</SelectItem>{members.map((m:any)=><SelectItem key={m.id} value={m.id}>{m.name || m.email}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Status</Label><Select value={form.status} onValueChange={(v)=>setForm((s:any)=>({...s,status:v??"scheduled"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map(s=><SelectItem key={s} value={s}>{statusLabel[s]}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Location / URL</Label><Input value={form.location || form.meetingUrl} onChange={(e)=>setForm((s:any)=>({...s,location:e.target.value, meetingUrl:e.target.value}))} placeholder="Office address or meeting link" /></div>
            <div className="space-y-1.5"><Label>Reminder (minutes before)</Label><Input type="number" min={0} value={form.reminderMinutes} onChange={(e)=>setForm((s:any)=>({...s,reminderMinutes:Number(e.target.value||0)}))} /></div>
            <div className="space-y-1.5"><Label>Lead ID (optional)</Label><Input value={form.leadId} onChange={(e)=>setForm((s:any)=>({...s,leadId:e.target.value}))} placeholder="Lead UUID" /></div>
            <div className="space-y-1.5"><Label>Student ID (optional)</Label><Input value={form.studentId} onChange={(e)=>setForm((s:any)=>({...s,studentId:e.target.value}))} placeholder="Student UUID" /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Meeting summary</Label><Input value={form.summary} onChange={(e)=>setForm((s:any)=>({...s,summary:e.target.value}))} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Discussion notes</Label><Input value={form.discussionNotes} onChange={(e)=>setForm((s:any)=>({...s,discussionNotes:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Outcome</Label><Input value={form.outcome} onChange={(e)=>setForm((s:any)=>({...s,outcome:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Follow-up date</Label><Input type="date" value={form.followUpDate} onChange={(e)=>setForm((s:any)=>({...s,followUpDate:e.target.value}))} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Next action</Label><Input value={form.nextAction} onChange={(e)=>setForm((s:any)=>({...s,nextAction:e.target.value}))} /></div>
          </div>
          <DialogFooter className="gap-2 flex-wrap">
            {editing && <Button variant="outline" onClick={()=>void createFollowUp()} disabled={busy}><Clock className="mr-2 h-4 w-4" />Create follow-up task</Button>}
            {editing && <Button variant="destructive" onClick={()=>void removeMeeting(editing.id)}>Delete</Button>}
            {conflicts.length>0 && <Button variant="secondary" onClick={()=>void save(true)} disabled={busy}>Save anyway</Button>}
            <Button variant="outline" onClick={()=>setOpen(false)}>Cancel</Button>
            <Button onClick={()=>void save(false)} disabled={busy || !form.title.trim() || !form.startAt || !form.endAt}>{busy?"Saving...":"Save meeting"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
