"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useMemo, useState } from "react";
import { Download, LogIn, LogOut, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
// lightweight tabs (no extra dependency)
import { useAuth } from "@/lib/auth/auth-context";

type AnyRow = Record<string, any>;

function fmtTime(v?: string | null) { return v ? new Date(v).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"; }
function fmtDate(v?: string | null) { return v ? new Date(v + "T00:00:00").toLocaleDateString() : "—"; }

export function AttendanceWorkspace() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<"me" | "team">("me");
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [attendance, setAttendance] = useState<AnyRow[]>([]);
  const [today, setToday] = useState<AnyRow[]>([]);
  const [openSession, setOpenSession] = useState<AnyRow | null>(null);
  const [summary, setSummary] = useState<AnyRow | null>(null);
  const [role, setRole] = useState<string>("member");
  const [tab, setTab] = useState<"attendance" | "leaves" | "reports">("attendance");

  const [leaves, setLeaves] = useState<AnyRow[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<AnyRow[]>([]);
  const [balances, setBalances] = useState<AnyRow[]>([]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveForm, setLeaveForm] = useState({ leaveTypeId: "", startDate: "", endDate: "", reason: "" });

  const [report, setReport] = useState<AnyRow[]>([]);

  const isAdmin = role === "owner" || role === "admin";
  const myToday = useMemo(() => today.find((r) => r.user_id === (user?.id)) ?? today[0] ?? null, [today, user?.id]);

  async function loadAll() {
    setLoading(true);
    try {
      const [aRes, lRes, rRes] = await Promise.all([
        fetch(`/api/attendance?month=${month}&scope=${scope}`, { cache: "no-store" }),
        fetch(`/api/attendance/leaves?scope=${scope}`, { cache: "no-store" }),
        fetch(`/api/attendance/report?month=${month}&scope=${scope}`, { cache: "no-store" }),
      ]);
      const [a, l, r] = await Promise.all([aRes.json(), lRes.json(), rRes.json()]);
      if (!aRes.ok) throw new Error(a.error || "Failed to load attendance");
      if (!lRes.ok) throw new Error(l.error || "Failed to load leaves");
      if (!rRes.ok) throw new Error(r.error || "Failed to load report");
      setAttendance(a.data ?? []); setToday(a.today ?? []); setOpenSession(a.openSession ?? null); setSummary(a.summary ?? null); setRole(a.role ?? "member");
      setLeaves(l.data ?? []); setLeaveTypes(l.leaveTypes ?? []); setBalances(l.balances ?? []);
      setReport(r.data ?? []);
    } catch (e: any) {
      toast.error(e.message || "Failed to load attendance module");
    } finally { setLoading(false); }
  }

  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- initial/param fetch
  useEffect(() => { void loadAll(); }, [month, scope]);

  async function punch(action: "check_in" | "check_out") {
    setBusy(true);
    try {
      let location: any = null;
      if (navigator.geolocation) {
        location = await new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
            () => resolve(null),
            { timeout: 4000 }
          );
        }).catch(() => null);
      }
      const res = await fetch("/api/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, location }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Action failed");
      toast.success(data.message || "Done");
      await loadAll();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  async function submitLeave() {
    setBusy(true);
    try {
      const res = await fetch("/api/attendance/leaves", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(leaveForm) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to submit leave");
      toast.success(data.message || "Leave submitted");
      setLeaveOpen(false); setLeaveForm({ leaveTypeId: "", startDate: "", endDate: "", reason: "" });
      await loadAll();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  async function reviewLeave(id: string, action: "approve" | "reject" | "cancel") {
    const comment = action === "cancel" ? "" : (window.prompt("Comment (optional)") ?? "");
    setBusy(true);
    try {
      const res = await fetch(`/api/attendance/leaves/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, comment }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      toast.success(data.message || "Updated");
      await loadAll();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }

  const statusColor: Record<string, string> = { present: "bg-emerald-100 text-emerald-800", late: "bg-amber-100 text-amber-800", half_day: "bg-orange-100 text-orange-800", absent: "bg-rose-100 text-rose-800", on_leave: "bg-sky-100 text-sky-800", pending: "bg-amber-100 text-amber-800", approved: "bg-emerald-100 text-emerald-800", rejected: "bg-rose-100 text-rose-800", cancelled: "bg-slate-100 text-slate-700" };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">Team</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Attendance & Leave</h1>
          <p className="mt-1 text-sm text-slate-500">Track check-ins, working hours, leave requests and monthly reports.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-[160px]" />
          {isAdmin && (
            <Select value={scope} onValueChange={(v) => setScope((v as "me" | "team") ?? "me")}>
              <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="me">My view</SelectItem>
                <SelectItem value="team">Team view</SelectItem>
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" onClick={() => window.open(`/api/attendance/report?month=${month}&scope=${scope}&format=csv`, "_blank")}>
            <Download className="mr-2 h-4 w-4" /> Export CSV
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">Present today</p><p className="mt-1 text-2xl font-semibold">{summary?.presentToday ?? (myToday ? 1 : 0)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">Late today</p><p className="mt-1 text-2xl font-semibold">{summary?.late ?? (myToday?.status === "late" ? 1 : 0)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">On leave</p><p className="mt-1 text-2xl font-semibold">{summary?.on_leave ?? (myToday?.status === "on_leave" ? 1 : 0)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">Absent today</p><p className="mt-1 text-2xl font-semibold">{summary?.absentToday ?? 0}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-slate-500">My status</p><div className="mt-2">{myToday ? <Badge className={statusColor[myToday.status] || ""}>{String(myToday.status).replace("_", " ")}</Badge> : <Badge variant="outline">Not checked in</Badge>}</div></CardContent></Card>
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Today</CardTitle>
            <p className="text-xs text-slate-500">Check in when you start work and check out when you finish.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => punch("check_in")} disabled={busy || !!openSession}><LogIn className="mr-2 h-4 w-4" /> Check in</Button>
            <Button variant="outline" onClick={() => punch("check_out")} disabled={busy || !openSession}><LogOut className="mr-2 h-4 w-4" /> Check out</Button>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-4 text-sm">
          <div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Check-in</p><p className="mt-1 font-medium">{fmtTime(myToday?.first_check_in_at)}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Check-out</p><p className="mt-1 font-medium">{fmtTime(myToday?.last_check_out_at)}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Work minutes</p><p className="mt-1 font-medium">{myToday?.work_minutes ?? 0}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Break minutes</p><p className="mt-1 font-medium">{myToday?.break_minutes ?? 0}</p></div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        {(["attendance","leaves","reports"] as const).map((t) => (
          <Button key={t} variant={tab === t ? "default" : "outline"} size="sm" onClick={() => setTab(t)}>
            {t === "attendance" ? "Attendance" : t === "leaves" ? "Leaves" : "Monthly report"}
          </Button>
        ))}
      </div>

      {tab === "attendance" && (
          <Card>
            <CardHeader><CardTitle className="text-base">Attendance records</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Status</TableHead><TableHead>Check in</TableHead><TableHead>Check out</TableHead><TableHead>Work min</TableHead><TableHead>Late min</TableHead></TableRow></TableHeader>
                <TableBody>
                  {loading ? <TableRow><TableCell colSpan={6} className="text-center text-slate-500">Loading...</TableCell></TableRow>
                    : attendance.length === 0 ? <TableRow><TableCell colSpan={6} className="text-center text-slate-500">No attendance records for this period.</TableCell></TableRow>
                    : attendance.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{fmtDate(r.attendance_date)}</TableCell>
                        <TableCell><Badge className={statusColor[r.status] || ""}>{String(r.status).replace("_", " ")}</Badge></TableCell>
                        <TableCell>{fmtTime(r.first_check_in_at)}</TableCell>
                        <TableCell>{fmtTime(r.last_check_out_at)}</TableCell>
                        <TableCell>{r.work_minutes ?? 0}</TableCell>
                        <TableCell>{r.late_minutes ?? 0}</TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
      )}

      {tab === "leaves" && (
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base">Leave requests</CardTitle>
                <p className="text-xs text-slate-500">Apply for leave and track approval status.</p>
              </div>
              <Button onClick={() => setLeaveOpen(true)}><Plus className="mr-2 h-4 w-4" /> Apply leave</Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {balances.length === 0 ? <p className="text-sm text-slate-500">No leave balances yet.</p> : balances.map((b) => (
                  <div key={b.id} className="rounded-lg border p-3">
                    <p className="text-xs text-slate-500">{b.leave_types?.name || "Leave"}</p>
                    <p className="mt-1 text-lg font-semibold">{Number(b.allocated ?? 0) - Number(b.used ?? 0)} <span className="text-xs font-normal text-slate-500">left</span></p>
                    <p className="text-[11px] text-slate-500">Used {Number(b.used ?? 0)} / {Number(b.allocated ?? 0)}</p>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>From</TableHead><TableHead>To</TableHead><TableHead>Reason</TableHead><TableHead>Status</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {leaves.length === 0 ? <TableRow><TableCell colSpan={6} className="text-center text-slate-500">No leave requests.</TableCell></TableRow>
                      : leaves.map((l) => (
                        <TableRow key={l.id}>
                          <TableCell>{l.leave_types?.name || l.leave_type_id}</TableCell>
                          <TableCell>{fmtDate(l.start_date)}</TableCell>
                          <TableCell>{fmtDate(l.end_date)}</TableCell>
                          <TableCell className="max-w-[240px] truncate">{l.reason}</TableCell>
                          <TableCell><Badge className={statusColor[l.status] || ""}>{l.status}</Badge></TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-2">
                              {l.status === "pending" && l.user_id === user?.id && <Button size="sm" variant="outline" onClick={() => reviewLeave(l.id, "cancel")}>Cancel</Button>}
                              {isAdmin && l.status === "pending" && <>
                                <Button size="sm" onClick={() => reviewLeave(l.id, "approve")}>Approve</Button>
                                <Button size="sm" variant="outline" onClick={() => reviewLeave(l.id, "reject")}>Reject</Button>
                              </>}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
      )}

      {tab === "reports" && (
          <Card>
            <CardHeader><CardTitle className="text-base">Monthly attendance report</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Present</TableHead><TableHead>Late</TableHead><TableHead>Half day</TableHead><TableHead>On leave</TableHead><TableHead>Total hours</TableHead><TableHead>Present %</TableHead></TableRow></TableHeader>
                <TableBody>
                  {report.length === 0 ? <TableRow><TableCell colSpan={7} className="text-center text-slate-500">No report data.</TableCell></TableRow>
                    : report.map((r) => (
                      <TableRow key={r.userId}>
                        <TableCell className="font-medium">{r.name}</TableCell>
                        <TableCell>{r.present}</TableCell>
                        <TableCell>{r.late}</TableCell>
                        <TableCell>{r.halfDay}</TableCell>
                        <TableCell>{r.onLeave}</TableCell>
                        <TableCell>{r.totalHours}</TableCell>
                        <TableCell>{r.presentPercent}%</TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
      )}

      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Apply for leave</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Leave type</Label>
              <Select value={leaveForm.leaveTypeId} onValueChange={(v) => setLeaveForm((s) => ({ ...s, leaveTypeId: v ?? "" }))}>
                <SelectTrigger><SelectValue placeholder="Select leave type" /></SelectTrigger>
                <SelectContent>{leaveTypes.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>Start date</Label><Input type="date" value={leaveForm.startDate} onChange={(e) => setLeaveForm((s) => ({ ...s, startDate: e.target.value }))} /></div>
              <div className="space-y-1.5"><Label>End date</Label><Input type="date" value={leaveForm.endDate} onChange={(e) => setLeaveForm((s) => ({ ...s, endDate: e.target.value }))} /></div>
            </div>
            <div className="space-y-1.5"><Label>Reason</Label><Input value={leaveForm.reason} onChange={(e) => setLeaveForm((s) => ({ ...s, reason: e.target.value }))} placeholder="Why do you need leave?" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeaveOpen(false)}>Cancel</Button>
            <Button onClick={submitLeave} disabled={busy || !leaveForm.leaveTypeId || !leaveForm.startDate || !leaveForm.endDate || !leaveForm.reason.trim()}>Submit</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
