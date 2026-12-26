"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type Notif = { id: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string; type: string };

export function NotificationsBell() {
  const [items, setItems] = useState<Notif[]>([]);
  const [unread, setUnread] = useState(0);

  async function load() {
    try {
      const res = await fetch("/api/notifications?limit=10", { cache: "no-store" });
      const d = await res.json();
      if (res.ok) { setItems(Array.isArray(d.data) ? d.data : []); setUnread(Number(d.unreadCount || 0)); }
    } catch {}
  }

  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load + polling
  useEffect(() => { void load(); const t = setInterval(() => void load(), 30000); return () => clearInterval(t); }, []);

  async function markAll() {
    await fetch("/api/notifications/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) });
    void load();
  }
  async function markOne(id: string) {
    await fetch("/api/notifications/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    void load();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Notifications">
          <Bell className="h-4 w-4" />
          {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel className="flex items-center justify-between">
          <span>Notifications</span>
          <div className="flex items-center gap-2">
            {unread > 0 && <Badge variant="secondary">{unread} new</Badge>}
            <button className="text-[10px] text-primary hover:underline" onClick={() => void markAll()}>Mark all read</button>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.length === 0 ? <div className="px-3 py-6 text-center text-xs text-slate-500">No notifications yet.</div> : items.map((n) => (
          <DropdownMenuItem key={n.id} asChild>
            <Link href={n.link || "/notifications"} className="flex flex-col items-start gap-0.5 py-2" onClick={() => { if (!n.read_at) void markOne(n.id); }}>
              <div className="flex w-full items-center gap-2">
                {!n.read_at && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                <span className="truncate text-xs font-medium text-slate-900">{n.title}</span>
              </div>
              {n.body && <span className="line-clamp-2 text-[10px] text-slate-500">{n.body}</span>}
              <span className="text-[9px] text-slate-400">{new Date(n.created_at).toLocaleString()}</span>
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link href="/notifications" className="justify-center text-xs text-primary">Open notifications center</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
