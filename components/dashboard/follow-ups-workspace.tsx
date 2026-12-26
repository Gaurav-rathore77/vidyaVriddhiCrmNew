"use client";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Row = Record<string, unknown>;
function asText(v: unknown) { return typeof v === "string" ? v : ""; }

export function FollowUpsWorkspace() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"today"|"overdue"|"upcoming"|"all">("today");
  const [q, setQ] = useState("");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/crm/follow-ups?limit=200", { cache: "no-store" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Failed to load follow-ups");
      setRows(Array.isArray(d.data) ? d.data : []);
    } catch (e: unknown) { toast.error(e instanceof Error ? e.message : "Failed to load"); }
    finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
  useEffect(() => { void load(); }, []);

  async function markDone(id: string) {
    const res = await fetch("/api/crm/follow-ups", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, record: { status: "Completed" } }) });
    if (!res.ok) { toast.error("Could not update follow-up"); return; }
    toast.success("Follow-up completed"); void load();
  }

  const now = new Date();
  const todayStr = now.toISOString().slice(0,10);
  const filtered = useMemo(() => {
    return rows.filter((r) => {
      const due = asText(r.due_at);
      const dueDay = due.slice(0,10);
      const status = asText(r.status);
      const name = `${asText(r.title)} ${asText(r.contact_name)}`.toLowerCase();
      if (q && !name.includes(q.toLowerCase())) return false;
      if (tab === "all") return true;
      if (tab === "today") return dueDay === todayStr && status !== "Completed";
      if (tab === "overdue") return dueDay < todayStr && status !== "Completed" && !!dueDay;
      if (tab === "upcoming") return dueDay > todayStr && status !== "Completed";
      return true;
    });
  }, [rows, tab, q, todayStr]);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">CRM</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Follow-ups</h1>
        <p className="mt-1 text-sm text-slate-500">Track today&apos;s, overdue and upcoming follow-ups.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["today","overdue","upcoming","all"] as const).map(t => <Button key={t} size="sm" variant={tab===t?"default":"outline"} onClick={()=>setTab(t)}>{t[0].toUpperCase()+t.slice(1)}</Button>)}
        <Input className="w-[220px]" placeholder="Search..." value={q} onChange={(e)=>setQ(e.target.value)} />
        <Button variant="outline" onClick={()=>void load()}>Refresh</Button>
      </div>
      <Card><CardHeader><CardTitle className="text-base">{tab[0].toUpperCase()+tab.slice(1)} follow-ups</CardTitle></CardHeader><CardContent className="overflow-x-auto p-0">
        <Table>
          <TableHeader><TableRow><TableHead>Title</TableHead><TableHead>Contact</TableHead><TableHead>Channel</TableHead><TableHead>Due</TableHead><TableHead>Priority</TableHead><TableHead>Status</TableHead><TableHead></TableHead></TableRow></TableHeader>
          <TableBody>
            {loading ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-slate-500">Loading...</TableCell></TableRow> : filtered.length===0 ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-slate-500">No follow-ups.</TableCell></TableRow> : filtered.map((r) => (
              <TableRow key={String(r.id)}>
                <TableCell className="font-medium">{asText(r.title)}</TableCell>
                <TableCell>{asText(r.contact_name)}</TableCell>
                <TableCell>{asText(r.channel)}</TableCell>
                <TableCell>{asText(r.due_at) ? new Date(asText(r.due_at)).toLocaleString() : "—"}</TableCell>
                <TableCell>{asText(r.priority)}</TableCell>
                <TableCell>{asText(r.status)}</TableCell>
                <TableCell>{asText(r.status) !== "Completed" && <Button size="sm" variant="outline" onClick={()=>void markDone(String(r.id))}>Complete</Button>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}
