"use client";

import {
  Archive,
  Inbox,
  MessageCircle,
  UserRoundCheck,
  UserRoundX,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { InboxCounts, InboxView } from "@/lib/inbox/types";

const VIEW_ITEMS = [
  { key: "all", label: "All conversations", shortLabel: "All", icon: Inbox },
  { key: "unread", label: "Unread", shortLabel: "Unread", icon: MessageCircle },
  { key: "mine", label: "Assigned to me", shortLabel: "Mine", icon: UserRoundCheck },
  { key: "unassigned", label: "Unassigned", shortLabel: "Unassigned", icon: UserRoundX },
  { key: "closed", label: "Closed conversations", shortLabel: "Closed", icon: Archive },
] as const;

type InboxFiltersProps = {
  activeView: InboxView;
  counts: InboxCounts;
  onViewChange: (view: InboxView) => void;
  currentAgentName: string;
  variant?: "sidebar" | "chips";
};

export function InboxFilters({
  activeView,
  counts,
  onViewChange,
  currentAgentName,
  variant = "sidebar",
}: InboxFiltersProps) {
  if (variant === "chips") {
    return (
      <div className="flex gap-1.5 overflow-x-auto pb-0.5 lg:hidden" aria-label="Conversation filters">
        {VIEW_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onViewChange(item.key)}
              aria-pressed={active}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors",
                active
                  ? "border-[#087b83] bg-[#087b83] text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:border-teal-200 hover:bg-teal-50/60",
              )}
            >
              <Icon className="h-3 w-3" />
              {item.shortLabel}
              <span
                className={cn(
                  "rounded-full px-1 text-[8px] font-bold tabular-nums",
                  active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500",
                )}
              >
                {counts[item.key]}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <aside className="hidden min-h-0 flex-col border-r border-slate-200 bg-slate-50/60 lg:flex">
      <div className="shrink-0 border-b border-slate-200 px-3 py-3.5">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#087b83]/10 text-[#087b83]">
            <MessageCircle className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <p className="text-[8px] font-bold uppercase tracking-[0.18em] text-slate-400">Team inbox</p>
            <p className="truncate text-[11px] font-semibold text-slate-800">Conversations</p>
          </div>
        </div>
      </div>

      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2" aria-label="Conversation views">
        {VIEW_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onViewChange(item.key)}
              aria-pressed={active}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[10px] font-semibold transition-colors",
                active
                  ? "bg-[#087b83] text-white shadow-sm"
                  : "text-slate-600 hover:bg-white hover:text-slate-900",
              )}
            >
              <Icon className={cn("h-3.5 w-3.5 shrink-0", active ? "text-white" : "text-slate-400")} />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <span
                className={cn(
                  "min-w-4 rounded-full px-1 py-0.5 text-right text-[8px] font-bold tabular-nums",
                  active ? "bg-white/20 text-white" : "bg-slate-200/70 text-slate-600",
                )}
              >
                {counts[item.key]}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-slate-200 p-3">
        <p className="text-[8px] font-bold uppercase tracking-[0.16em] text-slate-400">Signed in</p>
        <p className="mt-0.5 truncate text-[10px] font-semibold text-slate-600">{currentAgentName}</p>
      </div>
    </aside>
  );
}
