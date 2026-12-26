"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import {
  Archive,
  ArrowLeft,
  Check,
  FileText,
  History,
  LoaderCircle,
  MapPin,
  MessageCircle,
  PanelRight,
  Paperclip,
  RotateCcw,
  Send,
  Smile,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MessageBubble } from "@/components/inbox/message-bubble";
import { cn } from "@/lib/utils";
import { templateVariableCount } from "@/lib/whatsapp/template-status";
import {
  avatarToneClass,
  conversationStatusClass,
  conversationStatusLabel,
  formatDayLabel,
  getInitials,
} from "@/lib/inbox/format";
import type {
  InboxConversation,
  InboxEmployee,
  InboxMessage,
  InboxTemplate,
} from "@/lib/inbox/types";

const EMOJI_SET = [
  "😀", "😊", "🙂", "😍", "🤔", "😅", "😢", "🙏",
  "👍", "👏", "🎉", "✅", "📌", "📄", "📞", "💬",
  "🎓", "🏫", "✈️", "🌍", "💰", "📅", "⏰", "🔥",
];

const ACCEPTED_MEDIA_TYPES = [
  "image/jpeg", "image/png", "image/webp",
  "application/pdf", "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "audio/*", "video/*",
].join(",");

type ChatWindowProps = {
  conversation: InboxConversation | null;
  employees: InboxEmployee[];
  onAssign: (employeeId: string | null) => void;
  onToggleStatus: () => void;
  onOpenContact: () => void;
  onBack: () => void;
  onSendText: (text: string) => Promise<boolean>;
  onSendTemplate: (input: {
    templateName: string;
    languageCode: string;
    components?: Record<string, unknown>[];
  }) => Promise<boolean>;
  onSendMedia: (file: File, caption: string) => Promise<boolean>;
  onSendLocation: (input: {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
  }) => Promise<boolean>;
  uploadProgress: number | null;
  sending: boolean;
  templates: InboxTemplate[];
  templatesLoading: boolean;
  quickReplies?: Array<{ id: string; title: string; body: string }>;
  hasOlderMessages: boolean;
  onLoadOlder: () => void;
  messagesLoading: boolean;
  messagesError: string | null;
  onRetryMessages: () => void;
  onRetryMessage: (id: string) => Promise<boolean>;
  updating: boolean;
  canManageAll: boolean;
  currentAgentId: string | null;
};

export function ChatWindow({
  conversation,
  employees,
  onAssign,
  onToggleStatus,
  onOpenContact,
  onBack,
  onSendText,
  onSendTemplate,
  onSendMedia,
  onSendLocation,
  uploadProgress,
  sending,
  templates,
  templatesLoading,
  quickReplies = [],
  hasOlderMessages,
  onLoadOlder,
  messagesLoading,
  messagesError,
  onRetryMessages,
  onRetryMessage,
  updating,
  canManageAll,
  currentAgentId,
}: ChatWindowProps) {
  const [draft, setDraft] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [templateKey, setTemplateKey] = useState("");
  const [templateValues, setTemplateValues] = useState<Record<number, string>>({});
  const [now, setNow] = useState<number | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [locationOpen, setLocationOpen] = useState(false);
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [locationName, setLocationName] = useState("");
  const [locationAddress, setLocationAddress] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = scrollRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [conversation?.id, conversation?.messages.length]);

  useEffect(() => {
    let active = true;
    const update = () => {
      if (active) setNow(Date.now());
    };
    void Promise.resolve().then(update);
    const interval = window.setInterval(update, 30_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  const messageGroups = useMemo(() => {
    const groups: { label: string; messages: InboxMessage[] }[] = [];
    for (const message of conversation?.messages ?? []) {
      const label = formatDayLabel(message.at);
      const last = groups.at(-1);
      if (last?.label === label) last.messages.push(message);
      else groups.push({ label, messages: [message] });
    }
    return groups;
  }, [conversation]);

  if (!conversation) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 bg-slate-50/60 px-6 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-slate-400 shadow-sm ring-1 ring-slate-200">
          <MessageCircle className="h-5 w-5" />
        </span>
        <p className="text-sm font-semibold text-slate-700">Select a conversation</p>
        <p className="max-w-xs text-[11px] leading-relaxed text-slate-500">
          Choose a conversation from the list to view messages and reply.
        </p>
      </div>
    );
  }

  const windowExpiresAt = conversation.serviceWindowExpiresAt
    ? new Date(conversation.serviceWindowExpiresAt)
    : null;
  const windowOpen = Boolean(windowExpiresAt && now !== null && windowExpiresAt.getTime() > now);
  const selectedTemplate = templates.find(
    (template) => `${template.templateName}:${template.language}` === templateKey,
  ) ?? null;
  const templateVariables = selectedTemplate
    ? templateVariableCount(selectedTemplate.components)
    : 0;
  const assignedToMe = Boolean(currentAgentId && conversation.assignedTo === currentAgentId);
  const canChangeStatus = canManageAll || assignedToMe;
  const canUnassign = canManageAll || assignedToMe;
  const canAssignSelf = canManageAll || !conversation.assignedTo || assignedToMe;

  async function handleSendText() {
    if (sending) return;
    if (selectedFile) {
      const ok = await onSendMedia(selectedFile, draft.trim());
      if (ok) {
        setSelectedFile(null);
        setDraft("");
      }
      return;
    }
    const text = draft.trim();
    if (!text) return;
    const ok = await onSendText(text);
    if (ok) {
      setDraft("");
      setEmojiOpen(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    if (file) setSelectedFile(file);
    event.target.value = "";
  }

  async function handleSendLocation() {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (
      !Number.isFinite(lat) || lat < -90 || lat > 90
      || !Number.isFinite(lng) || lng < -180 || lng > 180
    ) {
      toast.error("Enter a valid latitude (-90 to 90) and longitude (-180 to 180).");
      return;
    }
    const ok = await onSendLocation({
      latitude: lat,
      longitude: lng,
      name: locationName.trim() || undefined,
      address: locationAddress.trim() || undefined,
    });
    if (ok) {
      setLocationOpen(false);
      setLatitude("");
      setLongitude("");
      setLocationName("");
      setLocationAddress("");
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSendText();
    }
  }

  async function handleSendTemplate() {
    if (!selectedTemplate || sending) return;
    const parameters = Array.from({ length: templateVariables }, (_, index) => {
      const value = (templateValues[index + 1] ?? "").trim();
      return { type: "text", text: value };
    });
    if (parameters.some((parameter) => !parameter.text)) {
      toast.error("Fill every template variable before sending.");
      return;
    }
    const components: Record<string, unknown>[] | undefined = parameters.length
      ? [{ type: "body", parameters }]
      : undefined;
    const ok = await onSendTemplate({
      templateName: selectedTemplate.templateName,
      languageCode: selectedTemplate.language,
      components,
    });
    if (ok) {
      setTemplateKey("");
      setTemplateValues({});
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-slate-50/50" aria-label={`Conversation with ${conversation.contact.name}`}>
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-2.5 py-2.5 sm:px-3.5">
        <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onBack} aria-label="Back to conversations">
          <ArrowLeft className="h-4 w-4" />
        </Button>

        <Avatar className="h-8 w-8 shrink-0 rounded-xl after:rounded-xl">
          <AvatarFallback className={cn("rounded-xl text-[10px] font-bold", avatarToneClass(conversation.contact.tone))}>
            {getInitials(conversation.contact.name)}
          </AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-[12px] font-bold text-slate-900">{conversation.contact.name}</p>
            <Badge
              variant="outline"
              className={cn("hidden shrink-0 px-1.5 py-0 text-[8px] sm:inline-flex", conversationStatusClass(conversation.status))}
            >
              {conversationStatusLabel(conversation.status)}
            </Badge>
          </div>
          <p className="truncate text-[10px] text-slate-500">{conversation.contact.phone}</p>
        </div>

        <div className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-[10px]" disabled={updating}>
                <UserPlus className="h-3 w-3" />
                <span className="hidden md:inline">Assign</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel>Assign conversation</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onAssign(null)} disabled={!canUnassign}>
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                  <UserPlus className="h-3 w-3" />
                </span>
                Unassigned
                {!conversation.assignedTo && <Check className="ml-auto h-3 w-3 text-teal-600" />}
              </DropdownMenuItem>
              {!canManageAll && conversation.assignedTo && !assignedToMe && (
                <DropdownMenuLabel className="text-[9px]">
                  Assigned to {employees.find((employee) => employee.id === conversation.assignedTo)?.name ?? "another agent"}
                </DropdownMenuLabel>
              )}
              {(canManageAll ? employees : employees.filter((employee) => employee.id === currentAgentId)).map((employee) => {
                const disabled = !canManageAll && !canAssignSelf;
                return (
                  <DropdownMenuItem
                    key={employee.id}
                    onClick={() => onAssign(employee.id)}
                    disabled={disabled}
                  >
                    <Avatar className="h-6 w-6 rounded-full">
                      <AvatarFallback className={cn("rounded-full text-[8px] font-bold", avatarToneClass(employee.tone))}>
                        {employee.initials}
                      </AvatarFallback>
                    </Avatar>
                    <span className="min-w-0 flex-1 truncate">{employee.name}</span>
                    <span className="text-[9px] text-muted-foreground">{employee.role}</span>
                    {conversation.assignedTo === employee.id && <Check className="h-3 w-3 text-teal-600" />}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2 text-[10px]"
            onClick={onToggleStatus}
            disabled={updating || !canChangeStatus}
            title={!canChangeStatus
              ? "Only the assigned sales executive or a workspace admin can change this conversation."
              : undefined}
          >
            {conversation.status === "closed" ? <RotateCcw className="h-3 w-3" /> : <Archive className="h-3 w-3" />}
            <span className="hidden sm:inline">{conversation.status === "closed" ? "Reopen" : "Close"}</span>
          </Button>

          <Button
            variant="ghost"
            size="icon-sm"
            className="xl:hidden"
            onClick={onOpenContact}
            aria-label="Open contact details"
          >
            <PanelRight className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
        <div className="mx-auto flex max-w-3xl flex-col gap-3">
          {hasOlderMessages && (
            <div className="flex justify-center">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[10px]"
                onClick={onLoadOlder}
                disabled={messagesLoading}
              >
                {messagesLoading
                  ? <LoaderCircle className="mr-1 h-3 w-3 animate-spin" />
                  : <History className="mr-1 h-3 w-3" />}
                Load earlier messages
              </Button>
            </div>
          )}

          {messagesError && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] text-rose-800">
              <span className="min-w-0 flex-1">{messagesError}</span>
              <Button variant="link" size="sm" className="h-auto p-0 text-[10px] text-rose-800" onClick={onRetryMessages}>
                Retry
              </Button>
            </div>
          )}

          {messagesLoading && conversation.messages.length === 0 ? (
            <div className="flex min-h-40 items-center justify-center text-[11px] text-slate-500">
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin text-teal-600" />
              Loading messages…
            </div>
          ) : conversation.messages.length === 0 ? (
            <div className="flex min-h-40 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white/60 text-center">
              <MessageCircle className="h-5 w-5 text-slate-400" />
              <p className="mt-2 text-[11px] font-semibold text-slate-700">No messages yet</p>
              <p className="mt-1 text-[10px] text-slate-500">Start the conversation when the customer writes in.</p>
            </div>
          ) : (
            messageGroups.map((group) => (
              <div key={group.label} className="space-y-2">
                <div className="flex justify-center">
                  <span className="rounded-full bg-white/80 px-2 py-0.5 text-[9px] font-medium text-slate-400 ring-1 ring-slate-200">
                    {group.label}
                  </span>
                </div>
                {group.messages.map((message) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    onRetry={message.direction === "outgoing" && message.status === "failed"
                      ? () => void onRetryMessage(message.id)
                      : undefined}
                  />
                ))}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-white p-2.5 sm:p-3">
        <div
          className={cn(
            "mb-2 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[9px] font-medium",
            windowOpen
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-amber-200 bg-amber-50 text-amber-800",
          )}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", windowOpen ? "bg-emerald-500" : "bg-amber-500")} />
          {windowOpen
            ? `Customer service window open until ${windowExpiresAt ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(windowExpiresAt) : "later"}.`
            : "Customer service window closed. An approved template is required."}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_MEDIA_TYPES}
          className="hidden"
          onChange={handleFileChange}
          aria-hidden="true"
          tabIndex={-1}
        />

        {selectedFile && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[10px] text-teal-900">
            <FileText className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {selectedFile.name} · {formatFileSize(selectedFile.size)}
            </span>
            <button
              type="button"
              aria-label="Remove attachment"
              className="rounded p-0.5 hover:bg-teal-100"
              onClick={() => setSelectedFile(null)}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {sending && uploadProgress !== null && (
          <div className="mb-2" aria-live="polite">
            <div className="h-1 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#087b83] transition-[width] duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <p className="mt-1 text-[9px] text-slate-500">
              Uploading media… {uploadProgress}%
            </p>
          </div>
        )}

        {windowOpen ? (
          <div className="relative rounded-xl border border-slate-200 bg-slate-50/60 transition-colors focus-within:border-teal-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-teal-100">
            {emojiOpen && (
              <EmojiPicker
                onPick={(emoji) => {
                  setDraft((current) => `${current}${emoji}`);
                  setEmojiOpen(false);
                }}
              />
            )}

            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder="Type a reply…"
              aria-label="Message composer"
              className="max-h-28 min-h-9 w-full resize-none bg-transparent px-3 pt-2.5 text-[12px] leading-relaxed outline-none placeholder:text-slate-400"
            />

            <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
              <div className="flex items-center gap-0.5">
                {quickReplies.length > 0 && (
                  <select
                    className="h-8 max-w-[140px] rounded-md border border-slate-200 bg-white px-2 text-[10px] text-slate-600"
                    defaultValue=""
                    onChange={(e) => {
                      const qr = quickReplies.find((q) => q.id === e.target.value);
                      if (qr) setDraft((cur) => (cur ? `${cur}\n${qr.body}` : qr.body));
                      e.currentTarget.value = "";
                    }}
                    aria-label="Quick replies"
                  >
                    <option value="">Quick reply…</option>
                    {quickReplies.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
                  </select>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Insert emoji"
                  aria-expanded={emojiOpen}
                  onClick={() => setEmojiOpen((open) => !open)}
                >
                  <Smile className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Attach media"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Share a location"
                  onClick={() => setLocationOpen(true)}
                >
                  <MapPin className="h-4 w-4" />
                </Button>
              </div>

              <Button
                type="button"
                size="sm"
                onClick={() => void handleSendText()}
                disabled={(!draft.trim() && !selectedFile) || sending}
                className="h-7 gap-1 rounded-lg bg-[#087b83] px-2.5 text-[10px] text-white hover:bg-[#08656c]"
              >
                {sending ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                {selectedFile ? "Send media" : "Send"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/50 p-2.5">
            {templatesLoading ? (
              <p className="flex items-center gap-1.5 text-[10px] text-amber-800">
                <LoaderCircle className="h-3 w-3 animate-spin" />
                Loading approved templates…
              </p>
            ) : templates.length === 0 ? (
              <p className="text-[10px] leading-relaxed text-amber-800">
                No approved templates are synced for this WhatsApp number. Sync templates from Meta before messaging this contact.
              </p>
            ) : (
              <>
                <Select
                  value={templateKey}
                  onValueChange={(value) => {
                    setTemplateKey(value ?? "");
                    setTemplateValues({});
                  }}
                >
                  <SelectTrigger className="h-8 w-full border-amber-200 bg-white text-[11px]" aria-label="Choose an approved template">
                    <SelectValue placeholder="Choose an approved template" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((template) => (
                      <SelectItem key={template.id} value={`${template.templateName}:${template.language}`}>
                        {template.templateName} · {template.language} · {template.category}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {templateVariables > 0 && (
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {Array.from({ length: templateVariables }, (_, index) => (
                      <Input
                        key={index}
                        value={templateValues[index + 1] ?? ""}
                        onChange={(event) => setTemplateValues((current) => ({
                          ...current,
                          [index + 1]: event.target.value,
                        }))}
                        placeholder={`Variable {{${index + 1}}}`}
                        aria-label={`Template variable ${index + 1}`}
                        className="h-8 border-amber-200 bg-white text-[11px]"
                      />
                    ))}
                  </div>
                )}
                <p className="text-[9px] text-amber-700/80">
                  Only Meta-approved templates are listed. Variables are applied to the template body component.
                </p>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleSendTemplate()}
                    disabled={!selectedTemplate || sending}
                    className="h-7 gap-1 rounded-lg bg-[#087b83] px-2.5 text-[10px] text-white hover:bg-[#08656c]"
                  >
                    {sending ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                    Send template
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <Dialog open={locationOpen} onOpenChange={setLocationOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Share a location</DialogTitle>
            <DialogDescription>
              Send coordinates, with an optional place name and address.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="location-latitude">Latitude</Label>
                <Input
                  id="location-latitude"
                  value={latitude}
                  onChange={(event) => setLatitude(event.target.value)}
                  inputMode="decimal"
                  placeholder="18.5204"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="location-longitude">Longitude</Label>
                <Input
                  id="location-longitude"
                  value={longitude}
                  onChange={(event) => setLongitude(event.target.value)}
                  inputMode="decimal"
                  placeholder="73.8567"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="location-name">Place name</Label>
              <Input
                id="location-name"
                value={locationName}
                onChange={(event) => setLocationName(event.target.value)}
                placeholder="Vidyavriddhi office"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="location-address">Address</Label>
              <Input
                id="location-address"
                value={locationAddress}
                onChange={(event) => setLocationAddress(event.target.value)}
                placeholder="Street, city"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLocationOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => void handleSendLocation()}
              disabled={sending}
              className="bg-[#087b83] text-white hover:bg-[#08656c]"
            >
              {sending ? <LoaderCircle className="mr-1 h-3 w-3 animate-spin" /> : <MapPin className="mr-1 h-3 w-3" />}
              Send location
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  return (
    <div
      role="group"
      aria-label="Choose an emoji"
      className="absolute bottom-full left-1 z-20 mb-2 grid w-64 grid-cols-8 gap-0.5 rounded-xl border border-slate-200 bg-popover p-2 shadow-xl"
    >
      {EMOJI_SET.map((emoji) => (
        <button
          key={emoji}
          type="button"
          onClick={() => onPick(emoji)}
          className="flex h-7 w-7 items-center justify-center rounded-md text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}
