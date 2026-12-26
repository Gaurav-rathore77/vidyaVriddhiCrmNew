"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownToLine, BarChart3, FileText, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { downloadCsv } from "@/lib/csv";
import { formatINR } from "@/lib/format";

type Analytics = any;

export function ReportsWorkspace() {
  const [range, setRange] = useState("this_month");
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`/api/crm/analytics?range=${encodeURIComponent(range)}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load analytics");
      setData(json.data);
      setError(null);
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- load on filter change
  useEffect(() => { void load(); }, [range]);

  function exportCsv() {
    if (!data) return;
    const rows: (string|number)[][] = [["Section","Metric","Value"]];
    Object.entries(data.kpis || {}).forEach(([k,v]) => rows.push(["KPI", k, String(v)]));
    (data.funnel || []).forEach((s:any) => rows.push(["Funnel", s.stage, `${s.count} (${s.conversionFromPrev}%)`]));
    (data.counselors || []).forEach((c:any) => rows.push(["Counselor", c.counselor, `Leads:${c.leads} Apps:${c.applications} Admissions:${c.admissions} Meetings:${c.meetings}`]));
    rows.push(["WhatsApp","Incoming", data.whatsapp?.incoming ?? 0]);
    rows.push(["WhatsApp","Outgoing", data.whatsapp?.outgoing ?? 0]);
    rows.push(["WhatsApp","Read", data.whatsapp?.read ?? 0]);
    rows.push(["WhatsApp","Failed", data.whatsapp?.failed ?? 0]);
    downloadCsv(`vvcrm-analytics-${range}-${new Date().toISOString().slice(0,10)}.csv`, rows);
    toast.success("Report exported.");
  }

  const k = data?.kpis || {};
  const funnel = data?.funnel || [];
  const maxFunnel = Math.max(1, ...funnel.map((f:any)=>Number(f.count||0)));

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 md:space-y-7">
      <header className="crm-page-heading flex flex-col justify-between gap-4 px-5 py-5 sm:flex-row sm:items-center sm:px-7 sm:py-6">
        <div className="relative z-10">
          <div className="mb-2 flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[9px] font-bold tracking-[0.17em] text-primary"><span className="h-1.5 w-1.5 rounded-full bg-[#fe661d]" />INSIGHTS & ANALYTICS</span>
            <Badge variant="outline" className="text-[10px]">LIVE DATA</Badge>
          </div>
          <h1 className="text-[26px] font-semibold tracking-[-0.04em] text-slate-900 sm:text-[32px]">Reports</h1>
          <p className="mt-1.5 text-[13px] text-slate-500">Real-time CRM analytics across leads, admissions, counselors, WhatsApp and finance.</p>
        </div>
        <div className="relative z-10 flex flex-wrap gap-2">
          <Select value={range} onValueChange={(v)=>setRange(v ?? "this_month")}>
            <SelectTrigger className="w-[170px] bg-white"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="yesterday">Yesterday</SelectItem>
              <SelectItem value="this_week">This week</SelectItem>
              <SelectItem value="this_month">This month</SelectItem>
              <SelectItem value="last_month">Last month</SelectItem>
            </SelectContent>
          </Select>
          <Button className="h-10 rounded-xl bg-[#075fa3] px-4 hover:bg-[#064f88]" onClick={exportCsv} disabled={loading || !data}><ArrowDownToLine className="mr-2 h-4 w-4" />Export CSV</Button>
        </div>
      </header>

      {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">Could not load analytics: {error}</div>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi title="Total leads" value={k.totalLeads} href="/leads" icon={BarChart3} />
        <Kpi title="New leads" value={k.newLeads} href="/leads" icon={TrendingUp} />
        <Kpi title="Contacted" value={k.contactedLeads} href="/leads" icon={TrendingUp} />
        <Kpi title="Active students" value={k.activeStudents} href="/students" icon={FileText} />
        <Kpi title="Applications" value={k.applications} href="/applications" icon={FileText} />
        <Kpi title="Admissions" value={k.admissions} href="/applications" icon={TrendingUp} />
        <Kpi title="Revenue" value={loading ? "—" : formatINR(k.totalRevenue || 0)} href="/payments" icon={FileText} />
        <Kpi title="Pending payments" value={loading ? "—" : formatINR(k.pendingPayments || 0)} href="/payments" icon={FileText} />
        <Kpi title="Overdue tasks" value={k.overdueTasks} href="/tasks" icon={FileText} />
        <Kpi title="Upcoming meetings" value={k.upcomingMeetings} href="/meetings" icon={FileText} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="rounded-2xl border-border/80 shadow-sm">
          <CardHeader><CardTitle className="text-base">Conversion funnel</CardTitle><p className="text-xs text-muted-foreground">Lead to enrollment progression (real data)</p></CardHeader>
          <CardContent className="space-y-3">
            {loading ? <p className="text-sm text-muted-foreground">Loading...</p> : funnel.map((s:any) => (
              <Link key={s.stage} href={s.stage.includes("Application")||s.stage==="Offer"||s.stage==="Admission" ? "/applications" : "/leads"} className="block">
                <div className="mb-1 flex items-center justify-between text-xs"><span className="font-medium text-slate-700">{s.stage}</span><span className="text-slate-500">{s.count} · {s.conversionFromPrev}% from prev</span></div>
                <div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-[#087b83]" style={{width:`${Math.max(4,(Number(s.count||0)/maxFunnel)*100)}%`}} /></div>
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-border/80 shadow-sm">
          <CardHeader><CardTitle className="text-base">Enquiry trend</CardTitle><p className="text-xs text-muted-foreground">Leads by month</p></CardHeader>
          <CardContent className="h-[280px]">
            {loading ? <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading trend…</div> : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data?.leadTrend || []} margin={{ top: 8, right: 12, bottom: 0, left: -14 }}>
                  <CartesianGrid stroke="#e8edf3" strokeDasharray="4 5" vertical={false} />
                  <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: "#64748b", fontSize: 10 }} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fill: "#64748b", fontSize: 10 }} allowDecimals={false} />
                  <Tooltip />
                  <Line type="monotone" dataKey="count" stroke="#087b83" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="rounded-2xl border-border/80 shadow-sm">
          <CardHeader><CardTitle className="text-base">Counselor performance</CardTitle><p className="text-xs text-muted-foreground">Leads, applications, admissions, meetings (real data)</p></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="p-3">Counselor</th><th className="p-3">Leads</th><th className="p-3">Applications</th><th className="p-3">Admissions</th><th className="p-3">Meetings</th></tr></thead>
              <tbody>{(data?.counselors||[]).length===0 ? <tr><td className="p-4 text-slate-500" colSpan={5}>No data.</td></tr> : (data?.counselors||[]).map((c:any)=>(
                <tr key={c.counselor} className="border-b last:border-0"><td className="p-3 font-medium"><Link className="hover:text-primary" href="/leads">{c.counselor}</Link></td><td className="p-3">{c.leads}</td><td className="p-3">{c.applications}</td><td className="p-3">{c.admissions}</td><td className="p-3">{c.meetings}</td></tr>
              ))}</tbody>
            </table>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-border/80 shadow-sm">
          <CardHeader><CardTitle className="text-base">WhatsApp analytics</CardTitle><p className="text-xs text-muted-foreground">Delivery and conversation metrics</p></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {[
              ["Conversations", data?.whatsapp?.conversations],
              ["Incoming messages", data?.whatsapp?.incoming],
              ["Outgoing messages", data?.whatsapp?.outgoing],
              ["Delivered/read", data?.whatsapp?.delivered],
              ["Read", data?.whatsapp?.read],
              ["Failed", data?.whatsapp?.failed],
              ["Delivery rate", `${data?.whatsapp?.templateDelivery ?? 0}%`],
            ].map(([label,val])=> (
              <Link key={String(label)} href="/inbox" className="rounded-xl border bg-muted/20 p-4 hover:border-primary/30">
                <p className="text-xs font-medium text-muted-foreground">{label}</p>
                <p className="mt-2 text-xl font-semibold">{loading ? "—" : String(val ?? 0)}</p>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="rounded-2xl border-border/80 shadow-sm">
          <CardHeader><CardTitle className="text-base">Financial analytics</CardTitle><p className="text-xs text-muted-foreground">Collections, pending, overdue, refunds</p></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <Metric label="Total collected" value={formatINR(data?.financial?.totalCollected || 0)} href="/payments" loading={loading} />
            <Metric label="Pending" value={formatINR(data?.financial?.pending || 0)} href="/payments" loading={loading} />
            <Metric label="Overdue" value={formatINR(data?.financial?.overdue || 0)} href="/payments" loading={loading} />
            <Metric label="Refunds" value={formatINR(data?.financial?.refunds || 0)} href="/payments" loading={loading} />
          </CardContent>
        </Card>
        <Card className="rounded-2xl border-border/80 shadow-sm">
          <CardHeader><CardTitle className="text-base">Lead source mix</CardTitle><p className="text-xs text-muted-foreground">Click to open leads</p></CardHeader>
          <CardContent className="space-y-3">
            {(data?.leadSources||[]).length===0 ? <p className="text-sm text-muted-foreground">No lead sources yet.</p> : (data?.leadSources||[]).map((s:any)=> {
              const total = Math.max(1, k.totalLeads || 0);
              return <Link key={s.label} href="/leads" className="block"><div className="mb-1 flex justify-between text-xs"><span>{s.label}</span><span className="text-slate-500">{s.count}</span></div><div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-[#075fa3]" style={{width:`${Math.max(4,(s.count/total)*100)}%`}} /></div></Link>;
            })}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ title, value, href, icon: Icon }: { title: string; value: any; href: string; icon: any }) {
  return (
    <Link href={href} className="block">
      <Card className="rounded-2xl border-border/80 shadow-sm transition-colors hover:border-primary/30">
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-2"><p className="text-xs font-medium text-muted-foreground">{title}</p><Icon className="h-4 w-4 text-slate-400" /></div>
          <p className="mt-2 text-2xl font-semibold">{value ?? "—"}</p>
        </CardContent>
      </Card>
    </Link>
  );
}

function Metric({ label, value, href, loading }: { label: string; value: string; href: string; loading: boolean }) {
  return <Link href={href} className="rounded-xl border bg-muted/20 p-4 hover:border-primary/30"><p className="text-xs font-medium text-muted-foreground">{label}</p><p className="mt-2 text-xl font-semibold">{loading ? "—" : value}</p></Link>;
}
