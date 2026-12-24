"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, Info, Plus, RefreshCw, Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ChatWindow } from "@/components/inbox/chat-window";
import { ContactPanel } from "@/components/inbox/contact-panel";
import { ConversationList } from "@/components/inbox/conversation-list";
import { InboxFilters } from "@/components/inbox/inbox-filters";
import { useWhatsAppInbox } from "@/hooks/use-whatsapp-inbox";
import type { InboxStatusFilter, InboxView } from "@/lib/inbox/types";
import { cn } from "@/lib/utils";

export function InboxWorkspace() {
  const [view, setView] = useState<InboxView>("all");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<InboxStatusFilter>("all");
  const [assignedFilter, setAssignedFilter] = useState("all");
  const [mobilePane, setMobilePane] = useState<"list" | "chat">("list");
  const [contactOpen, setContactOpen] = useState(false);

  const inbox = useWhatsAppInbox({
    view,
    status: statusFilter,
    search,
    assignedUserId: assignedFilter,
  });
  const connected = inbox.accounts.length > 0;
  const selected = inbox.selectedConversation;

  function changeView(nextView: InboxView) {
    setView(nextView);
    if (nextView === "closed") setStatusFilter("closed");
    else if (statusFilter === "closed") setStatusFilter("all");
  }

  function selectConversation(id: string) {
    inbox.selectConversation(id);
    setMobilePane("chat");
  }

  function resetFilters() {
    setView("all");
    setSearch("");
    setStatusFilter("all");
    setAssignedFilter("all");
  }

  function assignSelected(employeeId: string | null) {
    if (selected) void inbox.assign(selected.id, employeeId);
  }

  function toggleSelectedStatus() {
    if (selected) void inbox.toggleStatus(selected.id, selected.status);
  }

  async function addSelectedNote(note: string): Promise<boolean> {
    return selected ? inbox.addNote(selected.id, note) : false;
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-4">
      <header className="flex flex-col justify-between gap-3 border-b border-slate-200/80 pb-4 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-teal-800">
              Customer conversations
            </span>
            <Badge
              variant="outline"
              className={cn(
                "text-[9px] font-bold uppercase tracking-wide",
                connected
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-amber-300 bg-amber-50 text-amber-800",
              )}
            >
              {connected ? "Live inbox" : inbox.accountsLoaded ? "Not connected" : "Checking…"}
            </Badge>
            {connected && (
              <Badge
                variant="outline"
                className={cn(
                  "text-[9px] font-bold uppercase tracking-wide",
                  inbox.realtimeConnected
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-slate-50 text-slate-600",
                )}
              >
                <span className={cn("mr-1 h-1.5 w-1.5 rounded-full", inbox.realtimeConnected ? "bg-emerald-500" : "bg-slate-400")} />
                {inbox.realtimeConnected ? "Realtime" : "Polling"}
              </Badge>
            )}
          </div>
          <h1 className="text-[28px] font-semibold tracking-[-0.04em] text-slate-900 sm:text-[32px]">
            WhatsApp Inbox
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            A shared team inbox for student conversations, assignments, and internal notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => void inbox.refresh()}
            disabled={inbox.refreshing}
            aria-label="Refresh inbox"
            title="Refresh conversations"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", inbox.refreshing && "animate-spin")} />
          </Button>
          <Button variant="outline" size="sm" className="h-8 border-slate-200 bg-white text-[11px]" asChild>
            <Link href="/settings">
              <Settings2 className="mr-1.5 h-3.5 w-3.5" />
              Workspace settings
            </Link>
          </Button>
          <Button size="sm" className="h-8 bg-[#087b83] text-[11px] text-white hover:bg-[#08656c]" asChild>
            <Link href="/settings">
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {connected ? "Manage WhatsApp" : "Connect WhatsApp"}
            </Link>
          </Button>
        </div>
      </header>

      {inbox.error && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[11px] text-rose-900 sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {inbox.error}
          </span>
          <Button variant="outline" size="sm" className="h-7 shrink-0 text-[10px]" onClick={() => void inbox.refresh()}>
            Retry
          </Button>
        </div>
      )}

      {inbox.accountsLoaded && !connected && !inbox.loading ? (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-900">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <p>
            No WhatsApp number is connected to this workspace yet. Connect a number and configure the
            Meta webhook to receive real conversations.{" "}
            <Link href="/settings" className="font-semibold underline underline-offset-2">
              Open settings
            </Link>
          </p>
        </div>
      ) : connected ? (
        <div className="flex items-start gap-2 rounded-xl border border-teal-200 bg-teal-50/60 px-3.5 py-2.5 text-[11px] leading-relaxed text-teal-900">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <p>
            Connected to {inbox.accounts[0]?.displayPhoneNumber ?? "your WhatsApp number"}. Delivery and
            read statuses are updated by the Meta webhook, not by the send request.
          </p>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="grid h-[calc(100dvh-15rem)] min-h-[520px] grid-cols-1 lg:h-[calc(100dvh-13rem)] lg:grid-cols-[176px_320px_minmax(0,1fr)] xl:grid-cols-[192px_336px_minmax(0,1fr)_304px]">
          <InboxFilters
            activeView={view}
            counts={inbox.counts}
            onViewChange={changeView}
            currentAgentName={inbox.currentAgent?.name ?? "Your account"}
          />

          <div
            className={cn(
              "min-h-0 min-w-0 flex-col border-slate-200 lg:border-r",
              mobilePane === "list" ? "flex" : "hidden lg:flex",
            )}
          >
            <ConversationList
              conversations={inbox.conversations}
              selectedId={inbox.selectedId}
              onSelect={selectConversation}
              employeesById={inbox.employeesById}
              isUnread={(conversation) => conversation.unreadCount > 0}
              search={search}
              onSearchChange={setSearch}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              assignedFilter={assignedFilter}
              onAssignedFilterChange={setAssignedFilter}
              employees={inbox.employees}
              mobileFilters={(
                <InboxFilters
                  variant="chips"
                  activeView={view}
                  counts={inbox.counts}
                  onViewChange={changeView}
                  currentAgentName={inbox.currentAgent?.name ?? "Your account"}
                />
              )}
              onReset={resetFilters}
              loading={inbox.loading || inbox.refreshing}
              error={inbox.error}
              onRetry={() => void inbox.refresh()}
              connectedAccounts={inbox.accounts.length}
            />
          </div>

          <div
            className={cn(
              "min-h-0 min-w-0 flex-col",
              mobilePane === "chat" ? "flex" : "hidden lg:flex",
            )}
          >
            <ChatWindow
              key={selected?.id ?? "empty-chat"}
              conversation={selected}
              employees={inbox.employees}
              onAssign={assignSelected}
              onToggleStatus={toggleSelectedStatus}
              onOpenContact={() => setContactOpen(true)}
              onBack={() => setMobilePane("list")}
              onSendText={inbox.sendText}
              onSendTemplate={inbox.sendTemplate}
              onSendMedia={inbox.sendMedia}
              onSendLocation={inbox.sendLocation}
              uploadProgress={inbox.uploadProgress}
              sending={inbox.sending}
              templates={inbox.templates}
              templatesLoading={inbox.templatesLoading}
              hasOlderMessages={inbox.hasOlderMessages}
              onLoadOlder={() => void inbox.loadOlderMessages()}
              messagesLoading={inbox.messagesLoading}
              messagesError={inbox.messagesError}
              onRetryMessages={() => void inbox.retryMessages()}
              onRetryMessage={inbox.retryMessage}
              updating={inbox.updating}
              canManageAll={inbox.canManageAll}
              currentAgentId={inbox.currentAgentId}
            />
          </div>

          <aside className="hidden min-h-0 flex-col border-l border-slate-200 xl:flex">
            <ContactPanel
              key={selected?.id ?? "empty-contact"}
              conversation={selected}
              employees={inbox.employees}
              onAssign={assignSelected}
              onAddNote={addSelectedNote}
              noteSaving={inbox.noteSaving}
              canManageAll={inbox.canManageAll}
              currentAgentId={inbox.currentAgentId}
            />
          </aside>
        </div>
      </div>

      <Sheet open={contactOpen} onOpenChange={setContactOpen}>
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b border-slate-200 pr-12">
            <SheetTitle className="text-sm">Contact details</SheetTitle>
            <SheetDescription className="text-[11px]">
              Contact, lead, notes and conversation history.
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-hidden">
            <ContactPanel
              key={`sheet-${selected?.id ?? "empty-contact"}`}
              conversation={selected}
              employees={inbox.employees}
              onAssign={assignSelected}
              onAddNote={addSelectedNote}
              noteSaving={inbox.noteSaving}
              canManageAll={inbox.canManageAll}
              currentAgentId={inbox.currentAgentId}
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
