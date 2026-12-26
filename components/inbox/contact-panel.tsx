"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ExternalLink,
  History,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  StickyNote,
  Target,
  UserPlus,
  UserRound,
  UserRoundCheck,
  type LucideIcon,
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
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { avatarToneClass, getInitials, leadStatusClass } from "@/lib/inbox/format";
import type { InboxConversation, InboxEmployee } from "@/lib/inbox/types";

type ContactPanelProps = {
  conversation: InboxConversation | null;
  employees: InboxEmployee[];
  onAssign: (employeeId: string | null) => void;
  onAddNote: (note: string) => Promise<boolean>;
  onSaveTags?: (tags: string[]) => Promise<boolean>;
  noteSaving?: boolean;
  canManageAll: boolean;
  currentAgentId: string | null;
};

export function ContactPanel({
  conversation,
  employees,
  onAssign,
  onAddNote,
  onSaveTags,
  noteSaving = false,
  canManageAll,
  currentAgentId,
}: ContactPanelProps) {
  const [noteDraft, setNoteDraft] = useState("");
  const [tagDraft, setTagDraft] = useState("");

  if (!conversation) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-white px-6 text-center text-[11px] text-slate-500">
        Select a conversation to view contact details.
      </div>
    );
  }

  const { contact, lead } = conversation;
  const assignedToMe = Boolean(currentAgentId && conversation.assignedTo === currentAgentId);
  const canAssign = canManageAll || !conversation.assignedTo || assignedToMe;
  const assignableEmployees = canManageAll
    ? employees
    : employees.filter((employee) => employee.id === currentAgentId);
  const assignedEmployee = conversation.assignedTo
    ? employees.find((employee) => employee.id === conversation.assignedTo) ?? null
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      <div className="shrink-0 border-b border-slate-200 p-3.5">
        <div className="flex items-center gap-3">
          <Avatar className="h-11 w-11 shrink-0 rounded-2xl after:rounded-2xl">
            <AvatarFallback className={cn("rounded-2xl text-[12px] font-bold", avatarToneClass(contact.tone))}>
              {getInitials(contact.name)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-bold text-slate-900">{contact.name}</p>
            <p className="mt-0.5 truncate text-[10px] text-slate-500">{contact.phone}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Badge
            variant="outline"
            className={cn(
              "text-[8px]",
              contact.optIn
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-amber-200 bg-amber-50 text-amber-700",
            )}
          >
            {contact.optIn ? "WhatsApp opted in" : "Consent not recorded"}
          </Badge>
          {conversation.tags.map((tag) => (
            <Badge key={tag} variant="outline" className="border-teal-100 bg-teal-50 text-[8px] text-teal-700">
              {tag}
            </Badge>
          ))}
        </div>
        {onSaveTags && (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap gap-1">
              {["Hot lead", "Admission", "Fees", "Support"].map((t) => (
                <button key={t} type="button" className="rounded-full border border-slate-200 px-2 py-0.5 text-[9px] text-slate-600 hover:bg-slate-50" onClick={() => void onSaveTags(Array.from(new Set([...(conversation.tags || []), t])))}>{t}</button>
              ))}
            </div>
            <div className="flex gap-2">
              <Input value={tagDraft} onChange={(e) => setTagDraft(e.target.value)} placeholder="Add tag" className="h-8 text-[11px]" />
              <Button size="sm" variant="outline" className="h-8" onClick={() => { const t = tagDraft.trim(); if (!t) return; void onSaveTags(Array.from(new Set([...(conversation.tags || []), t]))).then((ok)=>{ if(ok) setTagDraft(""); }); }}>Add</Button>
            </div>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
        <section>
          <SectionTitle icon={UserRound} title="Contact information" />
          <dl className="mt-2 space-y-2 text-[10px]">
            <InfoRow icon={Phone} label="Phone" value={contact.phone} />
            <InfoRow icon={Phone} label="WhatsApp" value={`+${contact.waId}`} />
            <InfoRow icon={Mail} label="Email" value={contact.email} />
            <InfoRow icon={MapPin} label="Location" value={contact.city} />
          </dl>
        </section>

        <Separator />

        <section>
          <SectionTitle icon={UserRoundCheck} title="Assigned employee" />
          {assignedEmployee && (
            <p className="mt-2 text-[10px] font-medium text-slate-700">
              {assignedEmployee.name} · {assignedEmployee.role}
            </p>
          )}
          {canAssign ? (
            <Select
              value={conversation.assignedTo ?? "unassigned"}
              onValueChange={(value) => onAssign(value === "unassigned" ? null : value)}
            >
              <SelectTrigger className="mt-2 h-8 w-full text-[11px]" aria-label="Assign conversation">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unassigned">Unassigned</SelectItem>
                {assignableEmployees.map((employee) => (
                  <SelectItem key={employee.id} value={employee.id}>
                    {employee.name} · {employee.role}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="mt-2 rounded-lg bg-muted/40 px-2.5 py-2 text-[10px] text-muted-foreground">
              Only a workspace admin can reassign this conversation.
            </p>
          )}
        </section>

        <Separator />

        <section>
          <SectionTitle icon={Target} title="Related CRM lead" />
          {lead ? (
            <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-semibold text-slate-800">{lead.name}</p>
                  <p className="mt-0.5 truncate text-[9px] text-slate-500">Lead · {lead.id}</p>
                </div>
                <Badge variant="outline" className={cn("shrink-0 text-[8px]", leadStatusClass(lead.status))}>
                  {lead.status}
                </Badge>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[9px] text-slate-500">
                  Priority <span className="font-semibold text-slate-700">{lead.priority}</span>
                </span>
                <Button variant="link" size="sm" className="h-auto p-0 text-[9px]" asChild>
                  <Link href={`/leads?search=${encodeURIComponent(lead.name)}`}>
                    Open lead <ExternalLink className="ml-0.5 h-2.5 w-2.5" />
                  </Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-2 rounded-xl border border-dashed border-slate-200 p-3 text-center">
              <p className="text-[10px] leading-relaxed text-slate-500">
                No CRM lead is linked to this contact.
              </p>
              <Button variant="outline" size="sm" className="mt-2 h-7 text-[10px]" asChild>
                <Link href="/leads">
                  <UserPlus className="mr-1 h-3 w-3" />
                  Create lead
                </Link>
              </Button>
            </div>
          )}
        </section>

        <Separator />

        <section>
          <SectionTitle icon={StickyNote} title="Internal notes" />
          <div className="mt-2 space-y-2">
            {conversation.notes.length ? (
              conversation.notes.map((note, index) => (
                <p
                  key={`${note}-${index}`}
                  className="rounded-lg border border-amber-100 bg-amber-50/70 px-2.5 py-2 text-[10px] leading-relaxed text-amber-900"
                >
                  {note}
                </p>
              ))
            ) : (
              <p className="text-[10px] text-slate-500">No internal notes yet.</p>
            )}
            <textarea
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
              placeholder="Add a note for your team…"
              aria-label="New internal note"
              className="min-h-16 w-full resize-y rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] outline-none transition-colors focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
            />
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[10px]"
              disabled={!noteDraft.trim() || noteSaving}
              onClick={() => {
                void onAddNote(noteDraft).then((saved) => {
                  if (saved) setNoteDraft("");
                });
              }}
            >
              {noteSaving ? "Adding…" : "Add note"}
            </Button>
            <p className="text-[9px] leading-relaxed text-slate-400">
              Notes are visible to members of this workspace.
            </p>
          </div>
        </section>

        <Separator />

        <section>
          <SectionTitle icon={History} title="Conversation history" />
          {conversation.history.length ? (
            <ul className="mt-2 space-y-2">
              {conversation.history.map((item) => (
                <li key={item.id} className="rounded-lg border border-slate-100 bg-white px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-semibold text-slate-700">{item.summary}</p>
                    <span className="shrink-0 text-[8px] text-slate-400">{item.date}</span>
                  </div>
                  <p className="mt-1 text-[9px] text-slate-500">{item.outcome}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-[10px] text-slate-500">No previous conversations.</p>
          )}
        </section>

        {conversation.audit.length > 0 && (
          <>
            <Separator />
            <section>
              <SectionTitle icon={ShieldCheck} title="Conversation activity" />
              <ul className="mt-2 space-y-2">
                {conversation.audit.map((item) => (
                  <li key={item.id} className="rounded-lg border border-slate-100 bg-white px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-semibold text-slate-700">
                        {auditActionLabel(item.action)}
                      </p>
                      <span className="shrink-0 text-[8px] text-slate-400">
                        {auditDate(item.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-[9px] text-slate-500">
                      {auditDescription(item, employees)}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function auditActionLabel(action: string): string {
  switch (action) {
    case "assigned": return "Assigned";
    case "reassigned": return "Reassigned";
    case "unassigned": return "Unassigned";
    case "closed": return "Conversation closed";
    case "reopened": return "Conversation reopened";
    default: return "Status changed";
  }
}

function auditDescription(
  item: InboxConversation["audit"][number],
  employees: InboxEmployee[],
): string {
  const name = (id: string | null) =>
    (id ? employees.find((employee) => employee.id === id)?.name : null) ?? "Unknown user";
  const actor = (item.actorUserId
    ? employees.find((employee) => employee.id === item.actorUserId)?.name
    : null) ?? "System";
  switch (item.action) {
    case "assigned":
      return `${actor} assigned this conversation to ${name(item.newAssignedUserId)}.`;
    case "reassigned":
      return `${actor} reassigned this conversation from ${name(item.oldAssignedUserId)} to ${name(item.newAssignedUserId)}.`;
    case "unassigned":
      return `${actor} unassigned this conversation from ${name(item.oldAssignedUserId)}.`;
    case "closed":
      return `${actor} closed the conversation.`;
    case "reopened":
      return `${actor} reopened the conversation.`;
    default:
      return `${actor} changed status from ${item.oldStatus ?? "unknown"} to ${item.newStatus ?? "unknown"}.`;
  }
}

function auditDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function SectionTitle({ icon: Icon, title }: { icon: LucideIcon; title: string }) {
  return (
    <h3 className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.16em] text-slate-400">
      <Icon className="h-3 w-3" />
      {title}
    </h3>
  );
}

function InfoRow({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="flex shrink-0 items-center gap-1 text-slate-500">
        <Icon className="h-2.5 w-2.5" />
        {label}
      </dt>
      <dd className="min-w-0 truncate text-right font-medium text-slate-700">{value}</dd>
    </div>
  );
}
