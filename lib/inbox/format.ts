import type {
  AvatarTone,
  ConversationStatus,
  MessageStatus,
} from "@/lib/inbox/types";

const IST = "Asia/Kolkata";

const timeFormatter = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: IST,
});

const shortDateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: IST,
});

const fullDateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: IST,
});

const dayKeyFormatter = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: IST,
});

const AVATAR_TONE_CLASS: Record<AvatarTone, string> = {
  teal: "bg-teal-100 text-teal-800",
  sky: "bg-sky-100 text-sky-800",
  orange: "bg-orange-100 text-orange-800",
  violet: "bg-violet-100 text-violet-800",
  rose: "bg-rose-100 text-rose-800",
  amber: "bg-amber-100 text-amber-800",
  emerald: "bg-emerald-100 text-emerald-800",
};

export function getInitials(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function avatarToneClass(tone: AvatarTone): string {
  return AVATAR_TONE_CLASS[tone];
}

/**
 * Uses the supplied reference time instead of the browser clock so server and
 * client renders stay deterministic.
 */
export function formatConversationTime(iso: string, referenceIso: string): string {
  const date = new Date(iso);
  const reference = new Date(referenceIso);
  const sameDay = dayKeyFormatter.format(date) === dayKeyFormatter.format(reference);
  return sameDay ? timeFormatter.format(date) : shortDateFormatter.format(date);
}

export function formatMessageTime(iso: string): string {
  return timeFormatter.format(new Date(iso));
}

export function formatDayLabel(iso: string): string {
  return fullDateFormatter.format(new Date(iso));
}

export function conversationStatusLabel(status: ConversationStatus): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function conversationStatusClass(status: ConversationStatus): string {
  if (status === "open") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "pending") return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
}

export function leadStatusClass(status: string): string {
  const value = status.toLowerCase();
  if (["admitted", "payment complete", "offer letter", "visa"].includes(value)) {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }
  if (["applied", "documents", "university application", "document verification"].includes(value)) {
    return "border-sky-200 bg-sky-50 text-sky-700";
  }
  if (["interested", "contacted", "registration"].includes(value)) {
    return "border-amber-200 bg-amber-50 text-amber-700";
  }
  if (value === "rejected") return "border-rose-200 bg-rose-50 text-rose-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
}

export function messageStatusLabel(status: MessageStatus): string {
  switch (status) {
    case "not-sent":
      return "Not sent";
    case "queued":
      return "Queued";
    case "sent":
      return "Sent";
    case "delivered":
      return "Delivered";
    case "read":
      return "Read";
    case "failed":
      return "Failed";
    case "received":
      return "Received";
  }
}
