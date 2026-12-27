"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Row = Record<string, unknown>;
const STAGES = ["Application started","Documents pending","Under verification","Submitted","Offer received","Admission confirmed","Enrolled"];

type DashboardData = { student?: Row; counselor?: { name: string; email: string } | null; applications?: Row[]; documents?: Row[]; meetings?: Row[]; payments?: Row[]; pendingPayments?: Row[]; outstandingAmount?: number; notifications?: Row[]; tickets?: Row[] };

export function PortalDashboard() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [tab, setTab] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [ticket, setTicket] = useState({ subject: "", category: "General", priority: "Medium", description: "" });
  const [uploading, setUploading] = useState(false);
  const [docName, setDocName] = useState(""); const [docType, setDocType] = useState("Passport"); const [docApp, setDocApp] = useState(""); const [docFile, setDocFile] = useState<File | null>(null);
  const [now] = useState(() => Date.now());

  async function load() {
    setLoading(true);
    const res = await fetch("/api/portal/dashboard", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(json.error || "Failed to load portal"); setLoading(false); return; }
    setData(json.data); setLoading(false);
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, []);

  async function logout() { await fetch("/api/portal/logout", { method: "POST" }); router.push("/portal/login"); router.refresh(); }

  async function submitTicket(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/portal/support", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ticket) });
    const j = await res.json(); if (!res.ok) return toast.error(j.error || "Failed"); toast.success("Ticket created"); setTicket({ subject:"", category:"General", priority:"Medium", description:"" }); void load();
  }

  async function uploadDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!docFile || !docName.trim()) return toast.error("Document name and file required");
    setUploading(true);
    const fd = new FormData(); fd.set("name", docName.trim()); fd.set("type", docType); if (docApp) fd.set("application_id", docApp); fd.set("file", docFile);
    const res = await fetch("/api/portal/documents", { method: "POST", body: fd });
    const j = await res.json(); setUploading(false);
    if (!res.ok) return toast.error(j.error || "Upload failed");
    toast.success("Document uploaded"); setDocName(""); setDocFile(null); void load();
  }

  async function previewDoc(id: string) {
    const res = await fetch(`/api/portal/documents/${id}/file`); const j = await res.json();
    if (!res.ok || !j.url) return toast.error(j.error || "Could not open document");
    window.open(j.url, "_blank");
  }

  async function meetingRequest(meetingId: string, type: "reschedule" | "cancel") {
    const note = window.prompt(type === "cancel" ? "Reason for cancellation (optional)" : "Preferred new time / note (optional)") || "";
    const res = await fetch("/api/portal/meeting-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meeting_id: meetingId, request_type: type, note }) });
    const j = await res.json(); if (!res.ok) return toast.error(j.error || "Request failed"); toast.success("Request submitted");
  }

  if (loading) return <div className="p-6 text-sm text-slate-500">Loading portal...</div>;
  if (!data) return <div className="p-6 text-sm text-red-600">Could not load portal.</div>;

  const student = data.student || {};
  const apps = (data.applications || []) as Row[];
  const docs = (data.documents || []) as Row[];
  const meetings = (data.meetings || []) as Row[];
  const payments = (data.payments || []) as Row[];
  const notifications = (data.notifications || []) as Row[];

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-col gap-3 rounded-2xl border bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">Student Portal</p>
          <h1 className="text-2xl font-semibold">Welcome, {String(student.name || "Student")}</h1>
          <p className="text-sm text-slate-500">{String(student.email || "")} Â· {String(student.course || "No course")} Â· {String(student.country || "")}</p>
        </div>
        <div className="flex gap-2"><Button variant="outline" onClick={()=>void load()}>Refresh</Button><Button variant="outline" onClick={()=>void logout()}>Sign out</Button></div>
      </div>

      <div className="flex flex-wrap gap-2">{["overview","applications","documents","payments","meetings","support","notifications"].map(t => <Button key={t} size="sm" variant={tab===t?"default":"outline"} onClick={()=>setTab(t)}>{t[0].toUpperCase()+t.slice(1)}</Button>)}</div>

      {tab === "overview" && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card><CardHeader><CardTitle className="text-sm">Application status</CardTitle></CardHeader><CardContent><div className="text-2xl font-semibold">{String(apps[0]?.status || student.status || "N/A")}</div><p className="text-xs text-slate-500 mt-1">{apps[0] ? String(apps[0].program || "") : "No application yet"}</p></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm">Pending documents</CardTitle></CardHeader><CardContent><div className="text-2xl font-semibold">{docs.filter(d=>String(d.status).toLowerCase()!=="verified" && String(d.status).toLowerCase()!=="approved").length}</div></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm">Outstanding amount</CardTitle></CardHeader><CardContent><div className="text-2xl font-semibold">â‚¹{Number(data.outstandingAmount||0).toLocaleString()}</div></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm">Assigned counselor</CardTitle></CardHeader><CardContent><div className="font-medium">{String(data.counselor?.name || "Not assigned")}</div><p className="text-xs text-slate-500 mt-1">{String(data.counselor?.email || "")}</p></CardContent></Card>
        <Card className="md:col-span-2"><CardHeader><CardTitle className="text-sm">Upcoming meetings</CardTitle></CardHeader><CardContent className="space-y-2">{meetings.filter(m=>new Date(String(m.start_at)).getTime() >= now-3600000).slice(0,3).map(m => <div key={String(m.id)} className="rounded-lg border p-3 text-sm"><div className="font-medium">{String(m.title)}</div><div className="text-xs text-slate-500">{new Date(String(m.start_at)).toLocaleString()} Â· {String(m.mode||"")} {m.meeting_link && /^https?:\/\//i.test(String(m.meeting_link)) ? <button className="text-primary underline ml-2" onClick={()=>window.open(String(m.meeting_link),"_blank","noopener,noreferrer")}>Join</button> : null}</div></div>)}{meetings.length===0 && <p className="text-sm text-slate-500">No upcoming meetings.</p>}</CardContent></Card>
        <Card className="md:col-span-2"><CardHeader><CardTitle className="text-sm">Recent notifications</CardTitle></CardHeader><CardContent className="space-y-2">{notifications.slice(0,4).map(n => <div key={String(n.id)} className="rounded-lg border p-3 text-sm"><div className="font-medium">{String(n.title)}</div><div className="text-xs text-slate-500">{String(n.message||"")}</div></div>)}{notifications.length===0 && <p className="text-sm text-slate-500">No notifications.</p>}</CardContent></Card>
      </div>}

      {tab === "applications" && <Card><CardHeader><CardTitle className="text-base">Application tracking</CardTitle></CardHeader><CardContent className="space-y-4">
        {apps.length===0 ? <p className="text-sm text-slate-500">No applications found.</p> : apps.map((a)=> {
          const current = String(a.stage || a.status || "Application started");
          const idx = Math.max(0, STAGES.findIndex(s=>s.toLowerCase()===current.toLowerCase()));
          return <div key={String(a.id)} className="rounded-xl border p-4">
            <div className="font-medium">{String(a.program || "Application")} <span className="text-slate-400">Â· {String(a.intake || "")}</span></div>
            <div className="text-xs text-slate-500 mt-1">Status: {String(a.status||"")} Â· Stage: {current}</div>
            <div className="mt-4 space-y-2">{STAGES.map((s,i)=>(<div key={s} className="flex items-center gap-3 text-sm"><span className={`h-2.5 w-2.5 rounded-full ${i<=idx?"bg-emerald-500":"bg-slate-200"}`} /><span className={i<=idx?"text-slate-900":"text-slate-400"}>{s}</span>{i===idx?<span className="ml-auto text-xs text-primary">Current</span>:null}</div>))}</div>
          </div>;
        })}
      </CardContent></Card>}

      {tab === "documents" && <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Card><CardHeader><CardTitle className="text-base">Upload document</CardTitle></CardHeader><CardContent>
          <form className="space-y-3" onSubmit={uploadDoc}>
            <div className="space-y-1.5"><Label>Document name</Label><Input value={docName} onChange={e=>setDocName(e.target.value)} required /></div>
            <div className="space-y-1.5"><Label>Type</Label><select className="w-full rounded-md border px-3 py-2 text-sm" value={docType} onChange={e=>setDocType(e.target.value)}>{["Passport","Transcript","Offer Letter","Visa","Financial","Other"].map(t=><option key={t} value={t}>{t}</option>)}</select></div>
            <div className="space-y-1.5"><Label>Application (optional)</Label><select className="w-full rounded-md border px-3 py-2 text-sm" value={docApp} onChange={e=>setDocApp(e.target.value)}><option value="">Select</option>{apps.map(a=><option key={String(a.id)} value={String(a.id)}>{String(a.program||a.id)}</option>)}</select></div>
            <div className="space-y-1.5"><Label>File</Label><Input type="file" onChange={e=>setDocFile(e.target.files?.[0] || null)} required /></div>
            <Button type="submit" className="w-full" disabled={uploading}>{uploading?"Uploading...":"Upload"}</Button>
            <p className="text-xs text-slate-500">You can only access your own documents.</p>
          </form>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">My documents</CardTitle></CardHeader><CardContent className="space-y-2">
          {docs.length===0 ? <p className="text-sm text-slate-500">No documents uploaded.</p> : docs.map(d => (
            <div key={String(d.id)} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
              <div><div className="font-medium">{String(d.name)}</div><div className="text-xs text-slate-500">{String(d.type)} Â· {String(d.status)}</div></div>
              <div className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>void previewDoc(String(d.id))}>Preview</Button></div>
            </div>
          ))}
        </CardContent></Card>
      </div>}

      {tab === "payments" && <Card><CardHeader><CardTitle className="text-base">Payments</CardTitle></CardHeader><CardContent className="space-y-3">
        <div className="rounded-lg border bg-slate-50 p-3 text-sm">Outstanding amount: <span className="font-semibold">â‚¹{Number(data.outstandingAmount||0).toLocaleString()}</span></div>
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Online payment gateway is not connected in this environment. No payment is marked successful from the portal. Please pay via the office/payment link shared by staff.</div>
        {payments.length===0 ? <p className="text-sm text-slate-500">No payment records.</p> : payments.map(p => (
          <div key={String(p.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm">
            <div><div className="font-medium">{String(p.currency||"INR")} {String(p.amount)} <span className="text-slate-400">Â· {String(p.status)}</span></div><div className="text-xs text-slate-500">Due: {String(p.due_date||"-")} Â· Paid: {String(p.paid_date||"-")} Â· Ref: {String(p.reference||"-")}</div></div>
            {["paid","success"].includes(String(p.status).toLowerCase()) ? <Button size="sm" variant="outline" onClick={()=>window.open(`/api/portal/payments/${String(p.id)}/receipt`, "_blank")}>Receipt</Button> : <span className="text-xs text-slate-500">Pending</span>}
          </div>
        ))}
      </CardContent></Card>}

      {tab === "meetings" && <Card><CardHeader><CardTitle className="text-base">Meetings</CardTitle></CardHeader><CardContent className="space-y-3">
        {meetings.length===0 ? <p className="text-sm text-slate-500">No meetings scheduled.</p> : meetings.map(m => (
          <div key={String(m.id)} className="rounded-lg border p-3 text-sm">
            <div className="font-medium">{String(m.title)}</div>
            <div className="text-xs text-slate-500">{new Date(String(m.start_at)).toLocaleString()} â€“ {new Date(String(m.end_at)).toLocaleString()} Â· {String(m.mode||"")} Â· {String(m.status||"")}</div>
            <div className="text-xs text-slate-500">Location: {String(m.location||"-")}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {m.meeting_link && /^https?:\/\//i.test(String(m.meeting_link)) ? <Button size="sm" variant="outline" onClick={()=>window.open(String(m.meeting_link),"_blank","noopener,noreferrer")}>Join link</Button> : null}
              <Button size="sm" variant="outline" onClick={()=>void meetingRequest(String(m.id),"reschedule")}>Request reschedule</Button>
              <Button size="sm" variant="outline" onClick={()=>void meetingRequest(String(m.id),"cancel")}>Request cancellation</Button>
            </div>
          </div>
        ))}
      </CardContent></Card>}

      {tab === "support" && <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Card><CardHeader><CardTitle className="text-base">Create support ticket</CardTitle></CardHeader><CardContent>
          <form className="space-y-3" onSubmit={submitTicket}>
            <div className="space-y-1.5"><Label>Subject</Label><Input value={ticket.subject} onChange={e=>setTicket(s=>({...s,subject:e.target.value}))} required /></div>
            <div className="space-y-1.5"><Label>Category</Label><select className="w-full rounded-md border px-3 py-2 text-sm" value={ticket.category} onChange={e=>setTicket(s=>({...s,category:e.target.value}))}>{["General","Documents","Payments","Application","Meeting","Technical"].map(c=><option key={c}>{c}</option>)}</select></div>
            <div className="space-y-1.5"><Label>Priority</Label><select className="w-full rounded-md border px-3 py-2 text-sm" value={ticket.priority} onChange={e=>setTicket(s=>({...s,priority:e.target.value}))}>{["Low","Medium","High","Urgent"].map(c=><option key={c}>{c}</option>)}</select></div>
            <div className="space-y-1.5"><Label>Description</Label><textarea className="min-h-[100px] w-full rounded-md border px-3 py-2 text-sm" value={ticket.description} onChange={e=>setTicket(s=>({...s,description:e.target.value}))} /></div>
            <Button type="submit" className="w-full">Submit ticket</Button>
          </form>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">My tickets</CardTitle></CardHeader><CardContent className="space-y-2">
          {((data.tickets || []) as Row[]).length===0 ? <p className="text-sm text-slate-500">No tickets yet.</p> : ((data.tickets || []) as Row[]).map(t => (
            <div key={String(t.id)} className="rounded-lg border p-3 text-sm">
              <div className="font-medium">{String(t.subject)}</div>
              <div className="text-xs text-slate-500">{String(t.category)} Â· {String(t.priority)} Â· {String(t.status)}</div>
              {t.description ? <div className="mt-1 text-xs text-slate-600">{String(t.description)}</div> : null}
            </div>
          ))}
        </CardContent></Card>
      </div>}

      {tab === "notifications" && <Card><CardHeader><CardTitle className="text-base">Notifications</CardTitle></CardHeader><CardContent className="space-y-2">
        {notifications.length===0 ? <p className="text-sm text-slate-500">No notifications.</p> : notifications.map(n => <div key={String(n.id)} className="rounded-lg border p-3 text-sm"><div className="font-medium">{String(n.title)}</div><div className="text-xs text-slate-500">{String(n.message||"")}</div><div className="text-xs text-slate-400 mt-1">{String(n.created_at||"")}</div></div>)}
      </CardContent></Card>}
    </div>
  );
}

