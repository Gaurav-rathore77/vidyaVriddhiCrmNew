"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { getInitials } from "@/lib/inbox/format";
import { useWhatsAppSocket } from "@/lib/realtime/use-whatsapp-socket";
import type {
  AvatarTone,
  ConversationStatus,
  InboxAccount,
  InboxApiAudit,
  InboxApiConversation,
  InboxApiHistory,
  InboxApiMessage,
  InboxApiNote,
  InboxConversation,
  InboxCounts,
  InboxEmployee,
  InboxHistoryItem,
  InboxMessage,
  InboxStatusFilter,
  InboxTemplate,
  InboxView,
  MessageStatus,
} from "@/lib/inbox/types";

type MemberApiRow = {
  id: string;
  email: string;
  name: string;
  role: "owner" | "admin" | "member";
};

type AccountApiRow = {
  id: string;
  business_account_id: string;
  phone_number_id: string;
  display_phone_number: string;
  verified_name: string | null;
  connection_status: string;
  token_expires_at: string | null;
};

type TemplateApiRow = {
  id: string;
  meta_template_id: string | null;
  template_name: string;
  language: string;
  category: string;
  approval_status: string;
  components: unknown;
  quality_score: string | null;
  rejected_reason: string | null;
  last_synced_at: string | null;
};

const EMPTY_COUNTS: InboxCounts = {
  all: 0,
  unread: 0,
  mine: 0,
  unassigned: 0,
  closed: 0,
};

const AVATAR_TONES: AvatarTone[] = ["teal", "sky", "orange", "violet", "rose", "amber", "emerald"];

function toneFor(value: string): AvatarTone {
  let hash = 0;
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function toCounts(value: unknown): InboxCounts {
  const record = typeof value === "object" && value !== null
    ? value as Record<string, unknown>
    : {};
  return {
    all: Number(record.all ?? 0) || 0,
    unread: Number(record.unread ?? 0) || 0,
    mine: Number(record.mine ?? 0) || 0,
    unassigned: Number(record.unassigned ?? 0) || 0,
    closed: Number(record.closed ?? 0) || 0,
  };
}

function toEmployee(member: MemberApiRow): InboxEmployee {
  return {
    id: member.id,
    name: member.name || member.email || "Team member",
    role: member.role.charAt(0).toUpperCase() + member.role.slice(1),
    initials: getInitials(member.name || member.email || "TM"),
    tone: toneFor(member.id),
  };
}

function toAccount(row: AccountApiRow): InboxAccount {
  return {
    id: row.id,
    businessAccountId: row.business_account_id,
    phoneNumberId: row.phone_number_id,
    displayPhoneNumber: row.display_phone_number,
    verifiedName: row.verified_name,
    connectionStatus: row.connection_status,
    tokenExpiresAt: row.token_expires_at,
  };
}

function toTemplate(row: TemplateApiRow): InboxTemplate {
  return {
    id: row.id,
    metaTemplateId: row.meta_template_id,
    templateName: row.template_name,
    language: row.language,
    category: row.category,
    approvalStatus: row.approval_status,
    components: row.components,
    qualityScore: row.quality_score,
    rejectedReason: row.rejected_reason,
    lastSyncedAt: row.last_synced_at,
  };
}

function toMessageStatus(status: string, direction: string): MessageStatus {
  if (direction === "inbound") return "received";
  if (["queued", "sent", "delivered", "read", "failed"].includes(status)) {
    return status as MessageStatus;
  }
  return "queued";
}

function messageBody(row: InboxApiMessage): string {
  const content = row.content ?? {};
  if (typeof content.text === "string" && content.text.trim()) return content.text;
  if (typeof content.caption === "string" && content.caption.trim()) return content.caption;
  const template = typeof content.template === "object" && content.template !== null
    ? content.template as Record<string, unknown>
    : null;
  if (template && typeof template.name === "string") return `Template · ${template.name}`;
  if (row.mediaId) return `${row.messageType} attachment`;
  return `[${row.messageType}]`;
}

function toMessage(row: InboxApiMessage): InboxMessage {
  return {
    id: row.id,
    direction: row.direction === "inbound" ? "incoming" : "outgoing",
    messageType: row.messageType,
    body: messageBody(row),
    at: row.messageTimestamp,
    status: toMessageStatus(row.status, row.direction),
    attachment: row.mediaId
      ? {
        name: row.mediaFilename ?? (typeof row.content?.filename === "string" ? row.content.filename : `${row.messageType} attachment`),
        kind: row.messageType.toUpperCase(),
      }
      : undefined,
    content: row.content,
    whatsappMessageId: row.whatsappMessageId,
    senderUserId: row.senderUserId,
    errorDetails: row.errorDetails,
    mediaSignedUrl: row.mediaSignedUrl ?? null,
    mediaMimeType: row.mediaMimeType,
    mediaFilename: row.mediaFilename,
    mediaSize: row.mediaSize,
    mediaStatus: row.mediaStatus,
    mediaError: row.mediaError,
  };
}

function historyDate(value: string | null): string {
  if (!value) return "No date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "No date";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function toHistory(row: InboxApiHistory): InboxHistoryItem {
  return {
    id: row.id,
    date: historyDate(row.lastMessageAt),
    summary: row.lastMessagePreview || "Conversation",
    outcome: row.status,
  };
}

function toAudit(row: InboxApiAudit) {
  return {
    id: row.id,
    action: row.action,
    actorUserId: row.actorUserId,
    oldAssignedUserId: row.oldAssignedUserId,
    newAssignedUserId: row.newAssignedUserId,
    oldStatus: row.oldStatus,
    newStatus: row.newStatus,
    createdAt: row.createdAt,
  };
}

function toConversation(row: InboxApiConversation): InboxConversation {
  const priority = row.leadPriority === "Hot" || row.leadPriority === "Cold"
    ? row.leadPriority
    : "Warm";
  return {
    id: row.id,
    accountId: row.accountId,
    accountPhoneNumber: row.accountPhoneNumber,
    contact: {
      id: row.contactId,
      name: row.contactName,
      phone: row.contactPhone,
      waId: row.contactWaId,
      email: "Not recorded",
      city: "Not recorded",
      optIn: row.contactOptInStatus === "opted_in" || row.leadOptIn,
      tone: toneFor(row.contactId),
    },
    assignedTo: row.assignedUserId,
    status: row.status,
    unreadCount: row.unreadCount,
    lastMessageAt: row.lastMessageAt ?? row.createdAt,
    lastMessagePreview: row.lastMessagePreview ?? "No messages yet",
    lastMessageDirection: row.lastMessageDirection,
    serviceWindowExpiresAt: row.serviceWindowExpiresAt,
    messages: [],
    lead: row.leadId
      ? {
        id: row.leadId,
        name: row.leadName ?? "Linked lead",
        status: row.leadStatus ?? "Unknown",
        priority,
      }
      : null,
    leadOptIn: row.leadOptIn,
    notes: [],
    history: [],
    audit: [],
    tags: row.tags ?? [],
  };
}

function mergeMessages(existing: InboxMessage[], incoming: InboxMessage[]): InboxMessage[] {
  const byId = new Map(existing.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort(
    (left, right) => left.at.localeCompare(right.at) || left.id.localeCompare(right.id),
  );
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const payload: unknown = await response.json();
    return typeof payload === "object" && payload !== null
      ? payload as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function errorText(payload: Record<string, unknown>, fallback: string): string {
  return typeof payload.error === "string" ? payload.error : fallback;
}

export function useWhatsAppInbox(filters: {
  view: InboxView;
  status: InboxStatusFilter;
  search: string;
  assignedUserId: string;
  accountId?: string;
  tag?: string;
}) {
  const [debouncedSearch, setDebouncedSearch] = useState(filters.search);
  const [conversations, setConversations] = useState<InboxConversation[]>([]);
  const [counts, setCounts] = useState<InboxCounts>(EMPTY_COUNTS);
  const [accounts, setAccounts] = useState<InboxAccount[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [employees, setEmployees] = useState<InboxEmployee[]>([]);
  const [currentAgentId, setCurrentAgentId] = useState<string | null>(null);
  const [canManageAll, setCanManageAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedConversation, setSelectedConversation] = useState<InboxConversation | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [templates, setTemplates] = useState<InboxTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const olderLoadedRef = useRef(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(filters.search), 300);
    return () => window.clearTimeout(timeout);
  }, [filters.search]);

  const loadConversations = useCallback(async (options: { silent?: boolean } = {}) => {
    if (!options.silent) setRefreshing(true);
    try {
      const params = new URLSearchParams({
        view: filters.view,
        status: filters.status,
        limit: "50",
      });
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (filters.assignedUserId && filters.assignedUserId !== "all") {
        params.set("assignedUserId", filters.assignedUserId);
      }
      if (filters.accountId && filters.accountId !== "all") params.set("accountId", filters.accountId);
      if (filters.tag && filters.tag.trim()) params.set("tag", filters.tag.trim());
      const response = await fetch(`/api/whatsapp/conversations?${params}`, { cache: "no-store" });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(errorText(payload, "Could not load WhatsApp conversations."));
      }
      const rows = Array.isArray(payload.data) ? payload.data as InboxApiConversation[] : [];
      const mapped = rows.map(toConversation);
      const viewer = typeof payload.viewer === "object" && payload.viewer !== null
        ? payload.viewer as Record<string, unknown>
        : null;
      setConversations(mapped);
      setCounts(toCounts(payload.counts));
      setCanManageAll(viewer?.canManageAll === true);
      setError(null);
      setSelectedConversation((previous) => {
        if (!previous) return previous;
        const updated = mapped.find((conversation) => conversation.id === previous.id);
        return updated
          ? {
            ...updated,
            messages: previous.messages,
            notes: previous.notes,
            history: previous.history,
            audit: previous.audit,
          }
          : previous;
      });
    } catch (cause) {
      if (!options.silent) {
        setError(cause instanceof Error ? cause.message : "Could not load WhatsApp conversations.");
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [debouncedSearch, filters.assignedUserId, filters.status, filters.view, filters.accountId, filters.tag]);

  useEffect(() => {
    void Promise.resolve().then(() => loadConversations());
  }, [loadConversations]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadConversations({ silent: true });
    }, 25_000);
    return () => window.clearInterval(interval);
  }, [loadConversations]);

  useEffect(() => {
    let active = true;
    void fetch("/api/whatsapp/accounts", { cache: "no-store" })
      .then(async (response) => {
        const payload = await readJson(response);
        if (!response.ok) return;
        const rows = Array.isArray(payload.data) ? payload.data as AccountApiRow[] : [];
        if (active) setAccounts(rows.map(toAccount));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setAccountsLoaded(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/api/whatsapp/members", { cache: "no-store" })
      .then(async (response) => {
        const payload = await readJson(response);
        if (!response.ok) return;
        const rows = Array.isArray(payload.data) ? payload.data as MemberApiRow[] : [];
        if (!active) return;
        setEmployees(rows.map(toEmployee));
        if (typeof payload.currentUserId === "string") setCurrentAgentId(payload.currentUserId);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const loadMessages = useCallback(async (
    conversationId: string,
    options: { silent?: boolean; cursor?: string | null; appendOlder?: boolean } = {},
  ) => {
    if (!options.silent) setMessagesLoading(true);
    if (!options.silent) setMessagesError(null);
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (options.cursor) params.set("cursor", options.cursor);
      const response = await fetch(
        `/api/whatsapp/conversations/${conversationId}/messages?${params}`,
        { cache: "no-store" },
      );
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(errorText(payload, "Could not load WhatsApp messages."));
      }
      const data = typeof payload.data === "object" && payload.data !== null
        ? payload.data as Record<string, unknown>
        : {};
      if (typeof data.conversation !== "object" || data.conversation === null) {
        throw new Error("The WhatsApp server returned an invalid conversation.");
      }
      const conversation = toConversation(data.conversation as InboxApiConversation);
      const incoming = Array.isArray(data.messages)
        ? (data.messages as InboxApiMessage[]).map(toMessage)
        : [];
      const notes = Array.isArray(data.notes)
        ? (data.notes as InboxApiNote[]).map((note) => note.content)
        : [];
      const history = Array.isArray(data.history)
        ? (data.history as InboxApiHistory[]).map(toHistory)
        : [];
      const audit = Array.isArray(data.audit)
        ? (data.audit as InboxApiAudit[]).map(toAudit)
        : [];

      setSelectedConversation((previous) => {
        if (!previous || previous.id !== conversationId) {
          return { ...conversation, messages: incoming, notes, history, audit };
        }
        return {
          ...conversation,
          messages: options.appendOlder
            ? mergeMessages(previous.messages, incoming)
            : options.silent
              ? mergeMessages(previous.messages, incoming)
              : incoming,
          notes,
          history,
          audit,
        };
      });

      if (options.appendOlder || !olderLoadedRef.current) {
        setHasOlderMessages(payload.hasMore === true);
        setOlderCursor(typeof payload.nextCursor === "string" ? payload.nextCursor : null);
      }
    } catch (cause) {
      if (!options.silent) {
        setMessagesError(cause instanceof Error ? cause.message : "Could not load WhatsApp messages.");
      }
    } finally {
      if (!options.silent) setMessagesLoading(false);
    }
  }, []);

  const loadConversationsRef = useRef(loadConversations);
  const loadMessagesRef = useRef(loadMessages);
  const selectedIdRef = useRef(selectedId);
  const refreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    loadConversationsRef.current = loadConversations;
  }, [loadConversations]);

  useEffect(() => {
    loadMessagesRef.current = loadMessages;
  }, [loadMessages]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const refreshFromSocket = useCallback(() => {
    if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = window.setTimeout(() => {
      void loadConversationsRef.current({ silent: true });
      if (selectedIdRef.current) {
        void loadMessagesRef.current(selectedIdRef.current, { silent: true });
      }
    }, 250);
  }, []);

  const realtime = useWhatsAppSocket({
    conversationId: selectedId,
    onEvent: refreshFromSocket,
  });

  useEffect(() => () => {
    if (refreshTimerRef.current !== null) window.clearTimeout(refreshTimerRef.current);
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadMessages(selectedId, { silent: true });
      }
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [loadMessages, selectedId]);

  useEffect(() => {
    const accountId = selectedConversation?.accountId;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      if (!accountId) {
        setTemplates([]);
        setTemplatesLoading(false);
        return;
      }
      setTemplatesLoading(true);
      try {
        const response = await fetch(
          `/api/whatsapp/templates?accountId=${encodeURIComponent(accountId)}`,
          { cache: "no-store" },
        );
        const payload = await readJson(response);
        if (!response.ok || !active) return;
        const rows = Array.isArray(payload.data) ? payload.data as TemplateApiRow[] : [];
        setTemplates(rows.map(toTemplate).filter((template) => template.approvalStatus === "approved"));
      } catch {
        // A template list failure must not block the conversation.
      } finally {
        if (active) setTemplatesLoading(false);
      }
    });
    return () => { active = false; };
  }, [selectedConversation?.accountId]);

  const employeesById = useMemo(
    () => new Map(employees.map((employee) => [employee.id, employee])),
    [employees],
  );
  const currentAgent = currentAgentId ? employeesById.get(currentAgentId) ?? null : null;

  function selectConversation(id: string) {
    olderLoadedRef.current = false;
    setHasOlderMessages(false);
    setOlderCursor(null);
    setSelectedId(id);
    void loadMessages(id);
    const conversation = conversations.find((item) => item.id === id);
    if (conversation && conversation.unreadCount > 0) void markRead(id);
  }

  async function patchConversation(
    id: string,
    body: Record<string, unknown>,
  ): Promise<InboxConversation> {
    const response = await fetch(`/api/whatsapp/conversations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await readJson(response);
    if (!response.ok) {
      throw new Error(errorText(payload, "Could not update the WhatsApp conversation."));
    }
    if (typeof payload.data !== "object" || payload.data === null) {
      throw new Error("The WhatsApp server returned an invalid conversation.");
    }
    return toConversation(payload.data as InboxApiConversation);
  }

  function mergeConversation(updated: InboxConversation) {
    setConversations((current) => current.map(
      (conversation) => conversation.id === updated.id ? { ...updated, messages: conversation.messages } : conversation,
    ));
    setSelectedConversation((current) => current?.id === updated.id
      ? { ...updated, messages: current.messages, notes: current.notes, history: current.history, audit: current.audit }
      : current);
  }

  async function markRead(id: string) {
    setConversations((current) => current.map(
      (conversation) => conversation.id === id ? { ...conversation, unreadCount: 0 } : conversation,
    ));
    setSelectedConversation((current) => current?.id === id
      ? { ...current, unreadCount: 0 }
      : current);
    setCounts((current) => ({ ...current, unread: Math.max(0, current.unread - 1) }));
    try {
      await patchConversation(id, { markRead: true });
    } catch {
      void loadConversations({ silent: true });
    }
  }

  async function assign(id: string, employeeId: string | null) {
    setUpdating(true);
    try {
      const updated = await patchConversation(id, { assignedUserId: employeeId });
      mergeConversation(updated);
      toast.success(employeeId ? "Conversation assigned." : "Conversation unassigned.");
      void loadConversations({ silent: true });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not assign the conversation.");
    } finally {
      setUpdating(false);
    }
  }

  async function toggleStatus(id: string, currentStatus: ConversationStatus) {
    setUpdating(true);
    try {
      const nextStatus: ConversationStatus = currentStatus === "closed" ? "open" : "closed";
      const updated = await patchConversation(id, { status: nextStatus });
      mergeConversation(updated);
      toast.success(nextStatus === "closed" ? "Conversation closed." : "Conversation reopened.");
      void loadConversations({ silent: true });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not update the conversation.");
    } finally {
      setUpdating(false);
    }
  }

  async function addNote(id: string, content: string): Promise<boolean> {
    setNoteSaving(true);
    try {
      const response = await fetch(`/api/whatsapp/conversations/${id}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(errorText(payload, "Could not add the internal note."));
      }
      const note = payload.data as InboxApiNote;
      setSelectedConversation((current) => current?.id === id
        ? { ...current, notes: [...current.notes, note.content] }
        : current);
      toast.success("Internal note added.");
      return true;
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not add the internal note.");
      return false;
    } finally {
      setNoteSaving(false);
    }
  }

  async function sendMessage(
    body: Record<string, unknown>,
    optimisticBody: string,
  ): Promise<boolean> {
    if (!selectedId) return false;
    setSending(true);
    const temporaryId = `temp-${Date.now()}`;
    const optimistic: InboxMessage = {
      id: temporaryId,
      direction: "outgoing",
      messageType: typeof body.type === "string" ? body.type : "text",
      body: optimisticBody,
      at: new Date().toISOString(),
      status: "queued",
    };
    setSelectedConversation((current) => current
      ? { ...current, messages: [...current.messages, optimistic] }
      : current);

    try {
      const response = await fetch("/api/whatsapp/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, conversationId: selectedId }),
      });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(errorText(payload, "Could not send the WhatsApp message."));
      }
      if (typeof payload.data !== "object" || payload.data === null) {
        throw new Error("The WhatsApp server returned an invalid message.");
      }
      const saved = payload.data as InboxApiMessage;
      setSelectedConversation((current) => current
        ? {
          ...current,
          messages: current.messages.map((message) => message.id === temporaryId ? toMessage(saved) : message),
        }
        : current);
      void loadConversations({ silent: true });
      return true;
    } catch (cause) {
      setSelectedConversation((current) => current
        ? {
          ...current,
          messages: current.messages.map((message) => message.id === temporaryId
            ? { ...message, status: "failed" }
            : message),
        }
        : current);
      toast.error(cause instanceof Error ? cause.message : "Could not send the WhatsApp message.");
      return false;
    } finally {
      setSending(false);
    }
  }

  async function sendText(text: string): Promise<boolean> {
    return sendMessage({ type: "text", text }, text);
  }

  async function sendTemplate(input: {
    templateName: string;
    languageCode: string;
    components?: Record<string, unknown>[];
  }): Promise<boolean> {
    return sendMessage(
      {
        type: "template",
        templateName: input.templateName,
        languageCode: input.languageCode,
        components: input.components,
      },
      `Template · ${input.templateName}`,
    );
  }

  function sendMedia(file: File, caption: string): Promise<boolean> {
    if (!selectedId) return Promise.resolve(false);
    setSending(true);
    setUploadProgress(0);
    const form = new FormData();
    form.append("conversationId", selectedId);
    form.append("file", file);
    if (caption.trim()) form.append("caption", caption.trim());

    return new Promise<boolean>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/whatsapp/messages/media");
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          setUploadProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onload = () => {
        setSending(false);
        setUploadProgress(null);
        let payload: Record<string, unknown> = {};
        try {
          const parsed: unknown = JSON.parse(xhr.responseText);
          if (typeof parsed === "object" && parsed !== null) {
            payload = parsed as Record<string, unknown>;
          }
        } catch {
          payload = {};
        }
        if (xhr.status >= 200 && xhr.status < 300 && typeof payload.data === "object" && payload.data !== null) {
          const saved = payload.data as InboxApiMessage;
          setSelectedConversation((current) => current
            ? { ...current, messages: mergeMessages(current.messages, [toMessage(saved)]) }
            : current);
          void loadConversations({ silent: true });
          resolve(true);
          return;
        }
        toast.error(errorText(payload, "Could not send the media message."));
        resolve(false);
      };
      xhr.onerror = () => {
        setSending(false);
        setUploadProgress(null);
        toast.error("Network error while uploading media.");
        resolve(false);
      };
      xhr.send(form);
    });
  }

  async function sendLocation(input: {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
  }): Promise<boolean> {
    return sendMessage(
      {
        type: "location",
        latitude: input.latitude,
        longitude: input.longitude,
        name: input.name,
        address: input.address,
      },
      "Location shared",
    );
  }

  async function retryMessage(id: string): Promise<boolean> {
    try {
      const response = await fetch(`/api/whatsapp/messages/${id}/retry`, { method: "POST" });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(errorText(payload, "Could not retry the WhatsApp message."));
      }
      if (typeof payload.data !== "object" || payload.data === null) {
        throw new Error("The WhatsApp server returned an invalid message.");
      }
      const saved = payload.data as InboxApiMessage;
      setSelectedConversation((current) => current
        ? {
          ...current,
          messages: current.messages.map((message) => message.id === id ? toMessage(saved) : message),
        }
        : current);
      void loadConversations({ silent: true });
      toast.success("Message retried.");
      return true;
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not retry the WhatsApp message.");
      return false;
    }
  }

  async function loadOlderMessages() {
    if (!selectedId || !olderCursor) return;
    olderLoadedRef.current = true;
    await loadMessages(selectedId, { cursor: olderCursor, appendOlder: true });
  }

  function retryMessages() {
    if (selectedId) void loadMessages(selectedId);
  }

  return {
    conversations,
    counts,
    accounts,
    accountsLoaded,
    employees,
    employeesById,
    currentAgent,
    currentAgentId,
    canManageAll,
    realtimeConnected: realtime.connected,
    loading,
    refreshing,
    error,
    refresh: () => loadConversations(),
    selectedId,
    selectedConversation,
    selectConversation,
    messagesLoading,
    messagesError,
    hasOlderMessages,
    loadOlderMessages,
    retryMessages,
    sending,
    uploadProgress,
    retryMessage,
    sendText,
    sendTemplate,
    sendMedia,
    sendLocation,
    templates,
    templatesLoading,
    updating,
    assign,
    toggleStatus,
    addNote,
    noteSaving,
  };
}
