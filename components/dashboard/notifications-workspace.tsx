"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

type Notif = { id: string; type: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string; priority: string };

export function NotificationsWorkspace() {
  const [items, setItems] = useState<Notif[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications?limit=100", { cache: "no-store" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Failed to load");
      setItems(Array.isArray(d.data) ? d.data : []);
    } catch (e: unknown) { toast.error(e instanceof Error ? e.message : "Failed to load notifications"); }
    finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
  useEffect(() => { void load(); }, []);

  async function markAll() {
    await fetch("/api/notifications/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) });
    void load();
  }
  async function markOne(id: string) {
    await fetch("/api/notifications/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    void load();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">System</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Notifications</h1>
          <p className="mt-1 text-sm text-slate-500">Stay updated on leads, tasks, meetings, approvals, payments and more.</p>
        </div>
        <Button variant="outline" onClick={() => void markAll()}>Mark all as read</Button>
      </div>
      <Card>
        <CardHeader><CardTitle className="text-base">Recent notifications</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {loading ? <p className="text-sm text-slate-500">Loading...</p> : items.length === 0 ? <p className="text-sm text-slate-500">No notifications.</p> : items.map((n) => (
            <div key={n.id} className={`rounded-lg border p-3 ${n.read_at ? "bg-white" : "bg-teal-50/40 border-teal-100"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {!n.read_at && <span className="h-2 w-2 rounded-full bg-primary" />}
                    <p className="text-sm font-medium text-slate-900">{n.title}</p>
                    <Badge variant="outline" className="text-[9px]">{n.type}</Badge>
                  </div>
                  {n.body && <p className="mt-1 text-xs text-slate-600">{n.body}</p>}
                  <p className="mt-1 text-[10px] text-slate-400">{new Date(n.created_at).toLocaleString()}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {n.link && <Button size="sm" variant="outline" asChild><Link href={n.link}>Open</Link></Button>}
                  {!n.read_at && <Button size="sm" variant="ghost" onClick={() => void markOne(n.id)}>Mark read</Button>}
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
