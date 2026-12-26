"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function PortalLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onLogin(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setMsg(null); setLoading(true);
    const supabase = createClient();
    if (!supabase) { setErr("Auth is not configured."); setLoading(false); return; }
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setLoading(false);
    if (error) { setErr(error.message); return; }
    router.push("/portal");
    router.refresh();
  }

  async function onReset() {
    setErr(null); setMsg(null);
    const supabase = createClient();
    if (!supabase) { setErr("Auth is not configured."); return; }
    if (!email.trim()) { setErr("Enter your email first."); return; }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/portal/reset-password` });
    if (error) setErr(error.message); else setMsg("Password reset email sent (if the account exists). ");
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">VVCRM</p>
          <CardTitle className="text-2xl">Student Portal</CardTitle>
          <p className="text-sm text-slate-500">Sign in to view your application, documents, payments and meetings.</p>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onLogin}>
            <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={email} onChange={(e)=>setEmail(e.target.value)} required /></div>
            <div className="space-y-1.5"><Label>Password</Label><Input type="password" value={password} onChange={(e)=>setPassword(e.target.value)} required /></div>
            {err && <p className="text-sm text-red-600">{err}</p>}
            {msg && <p className="text-sm text-emerald-700">{msg}</p>}
            <Button type="submit" className="w-full" disabled={loading}>{loading ? "Signing in..." : "Sign in"}</Button>
            <button type="button" onClick={()=>void onReset()} className="w-full text-sm text-primary underline-offset-4 hover:underline">Forgot password?</button>
          </form>
          <p className="mt-4 text-xs text-slate-500">Your account is activated by the VVCRM office. Contact support if you cannot sign in.</p>
        </CardContent>
      </Card>
    </div>
  );
}
