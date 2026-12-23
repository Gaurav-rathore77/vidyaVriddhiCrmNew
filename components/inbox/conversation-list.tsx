"use client";

import type { ReactNode } from "react";
import {
  LoaderCircle,
  Search,
  UserRoundCheck,
  UserRoundX,
} from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  avatarToneClass,
  conversationStatusClass,
  conversationStatusLabel,
  formatConversationTime,
  getInitials,
} from "@/lib/inbox/format";
import type {
  InboxConversation,
  InboxEmployee,
  InboxStatusFilter,
} from "@/lib/inbox/types";

type ConversationListProps = {
  conversations: InboxConversation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  employeesById: Map<string, InboxEmployee>;
  isUnread: (conversation: InboxConversation) => boolean;
  search: string;
  onSearchChange: (value: string) => void;
  statusFilter: InboxStatusFilter;
  onStatusFilterChange: (value: InboxStatusFilter) => void;
  assignedFilter: string;
  onAssignedFilterChange: (value: string) => void;
  employees: InboxEmployee[];
  mobileFilters: ReactNode;
  onReset: () => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  connectedAccounts?: number;
};

export function ConversationList({
  conversations,
  selectedId,
  onSelect,
  employeesById,
  isUnread,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  assignedFilter,
  onAssignedFilterChange,
  employees,
  mobileFilters,
  onReset,
  loading = false,
  error = null,
  onRetry,
  connectedAccounts = 0,
}: ConversationListProps) {
  const referenceNow = new Date().toISOString();

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-white" aria-label="Conversations">
      <div className="shrink-0 space-y-2.5 border-b border-slate-200 px-3 pb-3 pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[8px] font-bold uppercase tracking-[0.18em] text-slate-400">Shared inbox</p>
            <h2 className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
              Conversations
              <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-500">
                {conversations.length}
              </span>
              {loading && <LoaderCircle className="h-3 w-3 animate-spin text-slate-400" />}
            </h2>
          </div>
          <Badge
            variant="outline"
            className={cn(
              "shrink-0 text-[8px] font-bold uppercase tracking-wide",
              connectedAccounts > 0
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-amber-200 bg-amber-50 text-amber-800",
            )}
          >
            {connectedAccounts > 0 ? "Cloud API" : "Not connected"}
          </Badge>
        </div>

        {mobileFilters}

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search name, number or message…"
            aria-label="Search conversations"
            className="h-8 rounded-lg border-slate-200 bg-slate-50 pl-8 text-[11px] shadow-none focus-visible:bg-white"
          />
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <Select
            value={statusFilter}
            onValueChange={(value) => onStatusFilterChange((value ?? "all") as InboxStatusFilter)}
          >
            <SelectTrigger className="h-8 w-full rounded-lg border-slate-200 text-[10px]" aria-label="Filter conversations by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="closed">Closed</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={assignedFilter}
            onValueChange={(value) => onAssignedFilterChange(value ?? "all")}
          >
            <SelectTrigger className="h-8 w-full rounded-lg border-slate-200 text-[10px]" aria-label="Filter conversations by assigned employee">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All employees</SelectItem>
              <SelectItem value="unassigned">Unassigned</SelectItem>
              {employees.map((employee) => (
                <SelectItem key={employee.id} value={employee.id}>
                  {employee.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && conversations.length === 0 ? (
          <div className="space-y-2 p-2" aria-label="Loading conversations">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="animate-pulse rounded-xl border border-slate-100 p-3">
                <div className="flex gap-2.5">
                  <div className="h-9 w-9 shrink-0 rounded-xl bg-slate-100" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="h-2.5 w-2/3 rounded bg-slate-100" />
                    <div className="h-2 w-1/2 rounded bg-slate-100" />
                    <div className="h-2 w-4/5 rounded bg-slate-100" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : error && conversations.length === 0 ? (
          <div className="flex h-full min-h-52 flex-col items-center justify-center px-6 text-center">
            <p className="text-[11px] font-semibold text-rose-700">Could not load conversations</p>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{error}</p>
            {onRetry && (
              <Button variant="outline" size="sm" className="mt-3 h-7 text-[10px]" onClick={onRetry}>
                Try again
              </Button>
            )}
          </div>
        ) : conversations.length === 0 ? (
          <div className="flex h-full min-h-52 flex-col items-center justify-center px-6 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <Search className="h-4 w-4" />
            </span>
            <p className="mt-3 text-[11px] font-semibold text-slate-700">No conversations match</p>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
              Try another search, status, or inbox view.
            </p>
            <Button variant="outline" size="sm" className="mt-3 h-7 text-[10px]" onClick={onReset}>
              Reset filters
            </Button>
          </div>
        ) : (
          conversations.map((conversation) => (
            <ConversationRow
              key={conversation.id}
              conversation={conversation}
              active={conversation.id === selectedId}
              unread={isUnread(conversation)}
              assignedEmployee={
                conversation.assignedTo
                  ? employeesById.get(conversation.assignedTo) ?? null
                  : null
              }
              referenceNow={referenceNow}
              onClick={() => onSelect(conversation.id)}
            />
          ))
        )}
      </div>
    </section>
  );
}

function ConversationRow({
  conversation,
  active,
  unread,
  assignedEmployee,
  referenceNow,
  onClick,
}: {
  conversation: InboxConversation;
  active: boolean;
  unread: boolean;
  assignedEmployee: InboxEmployee | null;
  referenceNow: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={cn(
        "group relative w-full border-b border-slate-100 px-3 py-3 text-left transition-colors",
        active ? "bg-teal-50/70" : "hover:bg-slate-50",
      )}
    >
      {active && (
        <span aria-hidden="true" className="absolute inset-y-3 left-0 w-[3px] rounded-r-full bg-[#087b83]" />
      )}
      <div className="flex gap-2.5">
        <Avatar className="h-9 w-9 shrink-0 rounded-xl after:rounded-xl">
          <AvatarFallback className={cn("rounded-xl text-[10px] font-bold", avatarToneClass(conversation.contact.tone))}>
            {getInitials(conversation.contact.name)}
          </AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className={cn("truncate text-[12px]", unread ? "font-bold text-slate-900" : "font-semibold text-slate-700")}>
              {conversation.contact.name}
            </p>
            <span className="shrink-0 text-[9px] font-medium text-slate-400">
              {formatConversationTime(conversation.lastMessageAt, referenceNow)}
            </span>
          </div>

          <p className="mt-0.5 truncate text-[10px] text-slate-500">{conversation.contact.phone}</p>

          <div className="mt-1 flex items-center gap-1.5">
            <p className={cn("min-w-0 flex-1 truncate text-[10px]", unread ? "font-medium text-slate-700" : "text-slate-500")}>
              {conversation.lastMessagePreview}
            </p>
            {unread && (
              <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[#087b83] px-1 text-[8px] font-bold text-white">
                {conversation.unreadCount}
              </span>
            )}
          </div>

          <div className="mt-1.5 flex items-center gap-1.5 overflow-hidden">
            {assignedEmployee ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[8px] font-semibold text-slate-600">
                <UserRoundCheck className="h-2.5 w-2.5" />
                {assignedEmployee.name.split(" ")[0]}
              </span>
            ) : (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[8px] font-semibold text-amber-700">
                <UserRoundX className="h-2.5 w-2.5" />
                Unassigned
              </span>
            )}
            <span className={cn("shrink-0 rounded-full border px-1.5 py-0.5 text-[8px] font-semibold", conversationStatusClass(conversation.status))}>
              {conversationStatusLabel(conversation.status)}
            </span>
            {conversation.tags.slice(0, 1).map((tag) => (
              <span key={tag} className="truncate rounded-full bg-teal-50 px-1.5 py-0.5 text-[8px] font-medium text-teal-700">
                {tag}
              </span>
            ))}
          </div>
        </div>
      </div>
    </button>
  );
}
