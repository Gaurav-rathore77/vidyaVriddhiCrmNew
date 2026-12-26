"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Row = Record<string, unknown>;

export function IntegrationsWorkspace() {
  const [tab, setTab] = useState<"calls"|"email"|"api"|"webhooks">("calls");
  const [calls, setCalls] = useState<Row[]>([]);
  const [emails, setEmails] = useState<Row[]>([]);
  const [keys, setKeys] = useState<Row[]>([]);
  const [hooks, setHooks] = useState<Row[]>([]);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [callForm, setCallForm] = useState({ phone_number: "", direction: "outbound", status: "logged", notes: "" });
  const [emailForm, setEmailForm] = useState({ to_email: "", subject: "", body_text: "" });
  const [keyName, setKeyName] = useState("");
  const [hookForm, setHookForm] = useState({ name: "", url: "", events: "lead.created,lead.updated" });

  async function load() {
    const [c,e,k,h] = await Promise.all([
      fetch("/api/integrations/calls", {cache:"no-store"}).then(r=>r.json()).catch(()=>({})),
      fetch("/api/integrations/email", {cache:"no-store"}).then(r=>r.json()).catch(()=>({})),
      fetch("/api/integrations/api-keys", {cache:"no-store"}).then(r=>r.json()).catch(()=>({})),
      fetch("/api/integrations/webhooks", {cache:"no-store"}).then(r=>r.json()).catch(()=>({})),
    ]);
    if (Array.isArray(c.data)) setCalls(c.data); if (Array.isArray(e.data)) setEmails(e.data); if (Array.isArray(k.data)) setKeys(k.data); if (Array.isArray(h.data)) setHooks(h.data);
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
  useEffect(() => { void load(); }, []);

  async function addCall() {
    const res = await fetch("/api/integrations/calls", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(callForm) });
    const d = await res.json(); if (!res.ok) return toast.error(d.error || "Failed"); toast.success("Call logged"); setCallForm({ phone_number:"", direction:"outbound", status:"logged", notes:"" }); void load();
  }
  async function addEmail() {
    const res = await fetch("/api/integrations/email", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(emailForm) });
    const d = await res.json(); if (!res.ok) return toast.error(d.error || "Failed"); toast.success(d.providerConfigured ? "Email queued" : "Email saved (provider not configured)"); setEmailForm({ to_email:"", subject:"", body_text:"" }); void load();
  }
  async function createKey() {
    const res = await fetch("/api/integrations/api-keys", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ name: keyName }) });
    const d = await res.json(); if (!res.ok) return toast.error(d.error || "Failed"); setNewKey(String(d.secretKey || "")); setKeyName(""); void load();
  }
  async function revokeKey(id: string) {
    await fetch(`/api/integrations/api-keys?id=${encodeURIComponent(id)}`, { method:"DELETE" }); void load();
  }
  async function addWebhook() {
    const res = await fetch("/api/integrations/webhooks", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ name: hookForm.name, url: hookForm.url, events: hookForm.events.split(",").map(s=>s.trim()).filter(Boolean) }) });
    const d = await res.json(); if (!res.ok) return toast.error(d.error || "Failed"); toast.success("Webhook saved"); setHookForm({ name:"", url:"", events:"lead.created,lead.updated" }); void load();
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">System</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Integrations</h1>
        <p className="mt-1 text-sm text-slate-500">Calls, email logs, API keys, webhooks and exports.</p>
      </div>
      <div className="flex flex-wrap gap-2">{(["calls","email","api","webhooks"] as const).map(t => <Button key={t} size="sm" variant={tab===t?"default":"outline"} onClick={()=>setTab(t)}>{t.toUpperCase()}</Button>)}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- file download endpoint */}
        <Button size="sm" variant="outline" asChild><a href="/api/integrations/export?entity=leads">Export Leads CSV</a></Button>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- file download endpoint */}
        <Button size="sm" variant="outline" asChild><a href="/api/integrations/export?entity=payments">Export Payments CSV</a></Button>
      </div>

      {tab==="calls" && <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Card><CardHeader><CardTitle className="text-base">Log call</CardTitle></CardHeader><CardContent className="space-y-3">
          <div className="space-y-1.5"><Label>Phone</Label><Input value={callForm.phone_number} onChange={(e)=>setCallForm(s=>({...s,phone_number:e.target.value}))} /></div>
          <div className="space-y-1.5"><Label>Direction</Label><select className="w-full rounded-md border px-3 py-2 text-sm" value={callForm.direction} onChange={(e)=>setCallForm(s=>({...s,direction:e.target.value}))}><option value="outbound">Outbound</option><option value="inbound">Inbound</option></select></div>
          <div className="space-y-1.5"><Label>Notes</Label><Input value={callForm.notes} onChange={(e)=>setCallForm(s=>({...s,notes:e.target.value}))} /></div>
          <Button onClick={()=>void addCall()} className="w-full">Save call log</Button>
          <p className="text-xs text-slate-500">Telephony provider not connected — logs are stored manually. Connect a provider for real calling/recordings.</p>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">Call history</CardTitle></CardHeader><CardContent className="space-y-2">{calls.length===0?<p className="text-sm text-slate-500">No call logs.</p>:calls.map(c=><div key={String(c.id)} className="rounded-lg border p-3 text-sm"><div className="font-medium">{String(c.phone_number)} <span className="text-slate-400">· {String(c.direction)}</span></div><div className="text-xs text-slate-500">{String(c.status)} · {String(c.created_at||"")}</div>{c.notes?<div className="mt-1 text-xs">{String(c.notes)}</div>:null}</div>)}</CardContent></Card>
      </div>}

      {tab==="email" && <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Card><CardHeader><CardTitle className="text-base">Send/log email</CardTitle></CardHeader><CardContent className="space-y-3">
          <div className="space-y-1.5"><Label>To</Label><Input value={emailForm.to_email} onChange={(e)=>setEmailForm(s=>({...s,to_email:e.target.value}))} /></div>
          <div className="space-y-1.5"><Label>Subject</Label><Input value={emailForm.subject} onChange={(e)=>setEmailForm(s=>({...s,subject:e.target.value}))} /></div>
          <div className="space-y-1.5"><Label>Message</Label><textarea className="min-h-[100px] w-full rounded-md border px-3 py-2 text-sm" value={emailForm.body_text} onChange={(e)=>setEmailForm(s=>({...s,body_text:e.target.value}))} /></div>
          <Button onClick={()=>void addEmail()} className="w-full">Save / queue email</Button>
          <p className="text-xs text-slate-500">No fake sends. If SMTP/provider is not configured, message is logged as not configured.</p>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">Email history</CardTitle></CardHeader><CardContent className="space-y-2">{emails.length===0?<p className="text-sm text-slate-500">No emails.</p>:emails.map(m=><div key={String(m.id)} className="rounded-lg border p-3 text-sm"><div className="font-medium">{String(m.subject)}</div><div className="text-xs text-slate-500">To: {String(m.to_email)} · {String(m.status)} · {String(m.provider||"")}</div>{m.error_message?<div className="mt-1 text-xs text-amber-700">{String(m.error_message)}</div>:null}</div>)}</CardContent></Card>
      </div>}

      {tab==="api" && <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Card><CardHeader><CardTitle className="text-base">API keys</CardTitle></CardHeader><CardContent className="space-y-3">
          <div className="space-y-1.5"><Label>Key name</Label><Input value={keyName} onChange={(e)=>setKeyName(e.target.value)} /></div>
          <Button onClick={()=>void createKey()} className="w-full" disabled={!keyName.trim()}>Generate key</Button>
          {newKey && <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs"><p className="font-medium">Copy now (shown once):</p><code className="break-all">{newKey}</code></div>}
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">Keys</CardTitle></CardHeader><CardContent className="space-y-2">{keys.length===0?<p className="text-sm text-slate-500">No API keys.</p>:keys.map(k=><div key={String(k.id)} className="flex items-center justify-between rounded-lg border p-3 text-sm"><div><div className="font-medium">{String(k.name)}</div><div className="text-xs text-slate-500">{String(k.key_prefix)}… · {k.is_active?"active":"revoked"}</div></div>{k.is_active?<Button size="sm" variant="outline" onClick={()=>void revokeKey(String(k.id))}>Revoke</Button>:null}</div>)}</CardContent></Card>
      </div>}

      {tab==="webhooks" && <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Card><CardHeader><CardTitle className="text-base">Webhook endpoint</CardTitle></CardHeader><CardContent className="space-y-3">
          <div className="space-y-1.5"><Label>Name</Label><Input value={hookForm.name} onChange={(e)=>setHookForm(s=>({...s,name:e.target.value}))} /></div>
          <div className="space-y-1.5"><Label>URL</Label><Input value={hookForm.url} onChange={(e)=>setHookForm(s=>({...s,url:e.target.value}))} placeholder="https://..." /></div>
          <div className="space-y-1.5"><Label>Events (comma separated)</Label><Input value={hookForm.events} onChange={(e)=>setHookForm(s=>({...s,events:e.target.value}))} /></div>
          <Button onClick={()=>void addWebhook()} className="w-full">Save webhook</Button>
          <p className="text-xs text-slate-500">Events: lead.created, lead.updated, student.created, application.updated, payment.received, task.completed.</p>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">Endpoints</CardTitle></CardHeader><CardContent className="space-y-2">{hooks.length===0?<p className="text-sm text-slate-500">No webhooks.</p>:hooks.map(h=><div key={String(h.id)} className="rounded-lg border p-3 text-sm"><div className="font-medium">{String(h.name)}</div><div className="text-xs text-slate-500 break-all">{String(h.url)}</div><div className="text-xs text-slate-500">{Array.isArray(h.events)?(h.events as string[]).join(", "):""}</div></div>)}</CardContent></Card>
      </div>}
    </div>
  );
}
