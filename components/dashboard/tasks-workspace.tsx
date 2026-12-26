"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Download, Plus, Search, Trash2 } from "lucide-react";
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

type Task = Record<string, any>;
const STATUSES = [
  { key: "todo", label: "To Do" },
  { key: "in_progress", label: "In Progress" },
  { key: "review", label: "Review" },
  { key: "done", label: "Done" },
  { key: "cancelled", label: "Cancelled" },
] as const;
const PRIORITIES = ["Low", "Medium", "High", "Urgent"] as const;

function fmt(v?: string | null) { return v ? new Date(v).toLocaleString() : "—"; }
function isOverdue(t: Task) { return t.due_at && !["done","cancelled"].includes(t.status) && new Date(t.due_at).getTime() < Date.now(); }

export function TasksWorkspace() {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [categories, setCategories] = useState<Task[]>([]);
  const [members, setMembers] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"kanban"|"list"|"calendar"|"overdue">("kanban");
  const [scope, setScope] = useState("my");
  const [q, setQ] = useState("");
  const [priority, setPriority] = useState("all");
  const [category, setCategory] = useState("all");
  const [assignee, setAssignee] = useState("all");
  const [role, setRole] = useState("member");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [form, setForm] = useState<any>({ title: "", description: "", priority: "Medium", status: "todo", dueAt: "", categoryId: "", assignedTo: "", leadId: "", studentId: "", applicationId: "", paymentId: "", isRecurring: false, recurrenceType: "weekly", recurrenceInterval: 1 });

  const isAdmin = role === "owner" || role === "admin";
  const params = useMemo(() => {
    const p = new URLSearchParams({ scope, page: "1", pageSize: "100" });
    if (q) p.set("q", q);
    if (priority !== "all") p.set("priority", priority);
    if (category !== "all") p.set("category", category);
    if (assignee !== "all" && isAdmin) p.set("assignee", assignee);
    if (view === "overdue") p.set("due", "overdue");
    return p.toString();
  }, [scope, q, priority, category, assignee, view, isAdmin]);

  async function load() {
    setLoading(true);
    try {
      const [tRes, mRes] = await Promise.all([
        fetch(`/api/tasks?${params}`, { cache: "no-store" }),
        fetch("/api/whatsapp/members", { cache: "no-store" }).catch(() => null),
      ]);
      const t = await tRes.json();
      if (!tRes.ok) throw new Error(t.error || "Failed to load tasks");
      setTasks(t.data ?? []); setCategories(t.categories ?? []); setRole(t.role ?? "member");
      if (mRes?.ok) { const m = await mRes.json(); setMembers(m.data ?? []); }
    } catch (e: any) { toast.error(e.message); } finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- fetch on filter change
  useEffect(() => { void load(); }, [params]);

  function openCreate() {
    setEditing(null);
    setForm({ title: "", description: "", priority: "Medium", status: "todo", dueAt: "", categoryId: "", assignedTo: user?.id ?? "", leadId: "", studentId: "", applicationId: "", paymentId: "", isRecurring: false, recurrenceType: "weekly", recurrenceInterval: 1 });
    setOpen(true);
  }
  function openEdit(t: Task) {
    setEditing(t);
    setForm({ title: t.title, description: t.description ?? "", priority: t.priority, status: t.status, dueAt: t.due_at ? t.due_at.slice(0,16) : "", categoryId: t.category_id ?? "", assignedTo: t.assigned_to ?? "", leadId: t.lead_id ?? "", studentId: t.student_id ?? "", applicationId: t.application_id ?? "", paymentId: t.payment_id ?? "", isRecurring: !!t.is_recurring, recurrenceType: t.recurrence_type ?? "weekly", recurrenceInterval: t.recurrence_interval ?? 1 });
    setOpen(true);
  }

  async function save() {
    setBusy(true);
    try {
      const payload = { ...form, dueAt: form.dueAt || null, categoryId: form.categoryId || null, assignedTo: form.assignedTo || null, leadId: form.leadId || null, studentId: form.studentId || null, applicationId: form.applicationId || null, paymentId: form.paymentId || null };
      const res = await fetch(editing ? `/api/tasks/${editing.id}` : "/api/tasks", { method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Save failed");
      toast.success(editing ? "Task updated" : "Task created"); setOpen(false); await load();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  async function move(taskId: string, status: string) {
    try {
      const res = await fetch(`/api/tasks/${taskId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Update failed");
      setTasks((prev) => prev.map((t) => t.id === taskId ? { ...t, status } : t));
    } catch (e: any) { toast.error(e.message); void load(); }
  }
  async function removeTask(id: string) {
    if (!confirm("Delete this task?")) return;
    const res = await fetch(`/api/tasks/${id}`, { method: "DELETE" });
    const data = await res.json(); if (!res.ok) { toast.error(data.error || "Delete failed"); return; }
    toast.success("Task deleted"); await load();
  }

  const visible = view === "overdue" ? tasks.filter(isOverdue) : tasks;
  const grouped = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const s of STATUSES) m.set(s.key, []);
    for (const t of visible) (m.get(t.status) ?? m.get("todo")!).push(t);
    return m;
  }, [visible]);

  const calendarDays = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of visible) { const k = t.due_at ? String(t.due_at).slice(0,10) : "No due date"; (map.get(k) ?? map.set(k, []).get(k)!).push(t); }
    return Array.from(map.entries()).sort((a,b) => a[0].localeCompare(b[0]));
  }, [visible]);

  const prioColor: Record<string,string> = { Low: "bg-slate-100 text-slate-700", Medium: "bg-blue-100 text-blue-700", High: "bg-amber-100 text-amber-800", Urgent: "bg-rose-100 text-rose-700" };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">Team</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Tasks</h1>
          <p className="mt-1 text-sm text-slate-500">Create, assign, track and complete team work.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => window.open(`/api/tasks?${params}&format=csv`, "_blank")}><Download className="mr-2 h-4 w-4" />CSV</Button>
          <Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />New task</Button>
        </div>
      </div>

      <Card><CardContent className="grid gap-3 p-4 md:grid-cols-6">
        <div className="md:col-span-2 relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input className="pl-8" placeholder="Search tasks..." value={q} onChange={(e)=>setQ(e.target.value)} /></div>
        <Select value={view} onValueChange={(v)=>setView((v as any) ?? "kanban")}><SelectTrigger><SelectValue placeholder="View" /></SelectTrigger><SelectContent><SelectItem value="kanban">Kanban</SelectItem><SelectItem value="list">List</SelectItem><SelectItem value="calendar">Calendar</SelectItem><SelectItem value="overdue">Overdue</SelectItem></SelectContent></Select>
        <Select value={scope} onValueChange={(v)=>setScope(v ?? "my")}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="my">My Tasks</SelectItem>{isAdmin && <SelectItem value="team">All Team Tasks</SelectItem>}</SelectContent></Select>
        <Select value={priority} onValueChange={(v)=>setPriority(v ?? "all")}><SelectTrigger><SelectValue placeholder="Priority" /></SelectTrigger><SelectContent><SelectItem value="all">All priorities</SelectItem>{PRIORITIES.map(p=><SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent></Select>
        <Select value={category} onValueChange={(v)=>setCategory(v ?? "all")}><SelectTrigger><SelectValue placeholder="Category" /></SelectTrigger><SelectContent><SelectItem value="all">All categories</SelectItem>{categories.map((c:any)=><SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
        {isAdmin && <Select value={assignee} onValueChange={(v)=>setAssignee(v ?? "all")}><SelectTrigger><SelectValue placeholder="Assignee" /></SelectTrigger><SelectContent><SelectItem value="all">All assignees</SelectItem>{members.map((m:any)=><SelectItem key={m.id} value={m.id}>{m.name || m.email}</SelectItem>)}</SelectContent></Select>}
      </CardContent></Card>

      {loading ? <Card><CardContent className="p-8 text-center text-sm text-slate-500">Loading tasks...</CardContent></Card> : view === "kanban" ? (
        <div className="grid gap-3 xl:grid-cols-5">
          {STATUSES.map((s) => (
            <div key={s.key} className="rounded-xl border bg-slate-50/60 p-2 min-h-[220px]" onDragOver={(e)=>e.preventDefault()} onDrop={(e)=>{ const id=e.dataTransfer.getData("taskId"); if(id) void move(id, s.key); }}>
              <div className="mb-2 flex items-center justify-between px-1"><p className="text-xs font-semibold text-slate-700">{s.label}</p><Badge variant="outline">{(grouped.get(s.key) ?? []).length}</Badge></div>
              <div className="space-y-2">
                {(grouped.get(s.key) ?? []).map((t) => (
                  <div key={t.id} draggable onDragStart={(e)=>e.dataTransfer.setData("taskId", t.id)} className="rounded-lg border bg-white p-3 shadow-sm cursor-grab active:cursor-grabbing" onClick={()=>openEdit(t)}>
                    <div className="flex items-start justify-between gap-2"><p className="text-sm font-medium text-slate-900 line-clamp-2">{t.title}</p>{isOverdue(t) && <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-rose-500" />}</div>
                    <div className="mt-2 flex flex-wrap gap-1.5"><Badge className={prioColor[t.priority] || ""}>{t.priority}</Badge>{t.task_categories?.name && <Badge variant="outline" className="text-[10px]">{t.task_categories.name}</Badge>}</div>
                    <p className="mt-2 text-[11px] text-slate-500">{t.due_at ? fmt(t.due_at) : "No due date"}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : view === "list" || view === "overdue" ? (
        <Card><CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader><TableRow><TableHead>Task</TableHead><TableHead>Status</TableHead><TableHead>Priority</TableHead><TableHead>Category</TableHead><TableHead>Due</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {visible.length === 0 ? <TableRow><TableCell colSpan={6} className="text-center text-slate-500 py-8">No tasks found.</TableCell></TableRow> : visible.map((t) => (
                <TableRow key={t.id} className="cursor-pointer" onClick={()=>openEdit(t)}>
                  <TableCell><div className="font-medium">{t.title}</div>{isOverdue(t) && <span className="text-[10px] text-rose-600">Overdue</span>}</TableCell>
                  <TableCell>{STATUSES.find(s=>s.key===t.status)?.label ?? t.status}</TableCell>
                  <TableCell><Badge className={prioColor[t.priority] || ""}>{t.priority}</Badge></TableCell>
                  <TableCell>{t.task_categories?.name ?? "—"}</TableCell>
                  <TableCell>{fmt(t.due_at)}</TableCell>
                  <TableCell><Button size="sm" variant="ghost" onClick={(e)=>{e.stopPropagation(); void removeTask(t.id);}}><Trash2 className="h-4 w-4 text-rose-500" /></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent></Card>
      ) : (
        <div className="space-y-3">
          {calendarDays.length === 0 ? <Card><CardContent className="p-8 text-center text-sm text-slate-500">No tasks to show.</CardContent></Card> : calendarDays.map(([day, items]) => (
            <Card key={day}><CardHeader className="py-3"><CardTitle className="text-sm flex items-center gap-2"><CalendarDays className="h-4 w-4" />{day}</CardTitle></CardHeader><CardContent className="space-y-2">{items.map((t)=>(<button key={t.id} onClick={()=>openEdit(t)} className="flex w-full items-center justify-between rounded-lg border p-3 text-left hover:bg-slate-50"><div><p className="text-sm font-medium">{t.title}</p><p className="text-[11px] text-slate-500">{t.task_categories?.name ?? "No category"}</p></div><Badge className={prioColor[t.priority] || ""}>{t.priority}</Badge></button>))}</CardContent></Card>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Edit task" : "Create task"}</DialogTitle></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2"><Label>Title *</Label><Input value={form.title} onChange={(e)=>setForm((s:any)=>({...s,title:e.target.value}))} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Description</Label><Input value={form.description} onChange={(e)=>setForm((s:any)=>({...s,description:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Priority</Label><Select value={form.priority} onValueChange={(v)=>setForm((s:any)=>({...s,priority:v??"Medium"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{PRIORITIES.map(p=><SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Status</Label><Select value={form.status} onValueChange={(v)=>setForm((s:any)=>({...s,status:v??"todo"}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map(s=><SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Category</Label><Select value={form.categoryId || "none"} onValueChange={(v)=>setForm((s:any)=>({...s,categoryId:v==="none"?"":v}))}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent><SelectItem value="none">None</SelectItem>{categories.map((c:any)=><SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Due date & time</Label><Input type="datetime-local" value={form.dueAt} onChange={(e)=>setForm((s:any)=>({...s,dueAt:e.target.value}))} /></div>
            <div className="space-y-1.5"><Label>Assign to</Label><Select value={form.assignedTo || "none"} onValueChange={(v)=>setForm((s:any)=>({...s,assignedTo:v==="none"?"":v}))}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent><SelectItem value="none">Unassigned</SelectItem>{members.map((m:any)=><SelectItem key={m.id} value={m.id}>{m.name || m.email}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Linked Lead ID (optional)</Label><Input value={form.leadId} onChange={(e)=>setForm((s:any)=>({...s,leadId:e.target.value}))} placeholder="Lead UUID" /></div>
            <div className="space-y-1.5"><Label>Linked Student ID</Label><Input value={form.studentId} onChange={(e)=>setForm((s:any)=>({...s,studentId:e.target.value}))} placeholder="Student UUID" /></div>
            <div className="space-y-1.5"><Label>Linked Application ID</Label><Input value={form.applicationId} onChange={(e)=>setForm((s:any)=>({...s,applicationId:e.target.value}))} placeholder="Application UUID" /></div>
            <div className="space-y-1.5"><Label>Recurrence</Label><Select value={form.isRecurring ? form.recurrenceType : "none"} onValueChange={(v)=>setForm((s:any)=>({...s,isRecurring:v!=="none",recurrenceType:v==="none"?"weekly":v}))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No recurrence</SelectItem><SelectItem value="daily">Daily</SelectItem><SelectItem value="weekly">Weekly</SelectItem><SelectItem value="monthly">Monthly</SelectItem><SelectItem value="custom">Custom (days)</SelectItem></SelectContent></Select></div>
            {form.isRecurring && <div className="space-y-1.5"><Label>Interval</Label><Input type="number" min={1} value={form.recurrenceInterval} onChange={(e)=>setForm((s:any)=>({...s,recurrenceInterval:Number(e.target.value||1)}))} /></div>}
          </div>
          <DialogFooter className="gap-2">
            {editing && <Button variant="destructive" onClick={()=>{ void removeTask(editing.id); setOpen(false); }}>Delete</Button>}
            <Button variant="outline" onClick={()=>setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={busy || !form.title.trim()}>{busy ? "Saving..." : "Save task"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
