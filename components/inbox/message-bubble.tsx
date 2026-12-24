"use client";

import {
  AlertCircle,
  Check,
  CheckCheck,
  CircleDashed,
  Clock3,
  Download,
  ExternalLink,
  FileText,
  LoaderCircle,
  MapPin,
  RotateCcw,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatMessageTime } from "@/lib/inbox/format";
import type { InboxMessage, MessageStatus } from "@/lib/inbox/types";

const STATUS_META: Record<Exclude<MessageStatus, "received">, { icon: LucideIcon; label: string }> = {
  "not-sent": { icon: CircleDashed, label: "Not sent" },
  queued: { icon: Clock3, label: "Sending" },
  sent: { icon: Check, label: "Sent" },
  delivered: { icon: CheckCheck, label: "Delivered" },
  read: { icon: CheckCheck, label: "Read" },
  failed: { icon: AlertCircle, label: "Failed" },
};

function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MessageBubble({
  message,
  onRetry,
}: {
  message: InboxMessage;
  onRetry?: () => void;
}) {
  const outgoing = message.direction === "outgoing";
  const url = message.mediaSignedUrl ?? null;
  const mediaType = message.messageType;
  const content = message.content ?? {};
  const filename = message.mediaFilename
    ?? (typeof content.filename === "string" ? content.filename : null);
  const isLocation = mediaType === "location";
  const latitude = Number(content.latitude);
  const longitude = Number(content.longitude);
  const hasLocation = Number.isFinite(latitude) && Number.isFinite(longitude);
  const voice = content.voice === true;

  return (
    <div className={cn("flex", outgoing ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[88%] rounded-2xl px-3 py-2 text-[12px] shadow-sm sm:max-w-[72%]",
          outgoing
            ? "rounded-br-md bg-[#087b83] text-white"
            : "rounded-bl-md border border-slate-200 bg-white text-slate-800",
        )}
      >
        {mediaType === "image" && (
          url ? (
            // Signed, short-lived private URL; next/image cannot optimize it safely.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt={filename ?? "WhatsApp image"}
              loading="lazy"
              className="mb-1.5 max-h-72 w-full rounded-lg object-cover"
            />
          ) : (
            <MediaUnavailable
              label="Image"
              status={message.mediaStatus}
              error={message.mediaError}
              outgoing={outgoing}
            />
          )
        )}

        {mediaType === "video" && (
          url ? (
            <video controls preload="metadata" src={url} className="mb-1.5 max-h-72 w-full rounded-lg">
              Your browser does not support video playback.
            </video>
          ) : (
            <MediaUnavailable
              label="Video"
              status={message.mediaStatus}
              error={message.mediaError}
              outgoing={outgoing}
            />
          )
        )}

        {mediaType === "audio" && (
          url ? (
            <div className="mb-1.5 min-w-[220px]">
              <p className={cn("mb-1 text-[9px] font-semibold uppercase tracking-wide", outgoing ? "text-white/70" : "text-slate-500")}>
                {voice ? "Voice message" : "Audio message"}
              </p>
              <audio controls preload="none" src={url} className="w-full max-w-[260px]">
                Your browser does not support audio playback.
              </audio>
            </div>
          ) : (
            <MediaUnavailable
              label={voice ? "Voice message" : "Audio"}
              status={message.mediaStatus}
              error={message.mediaError}
              outgoing={outgoing}
            />
          )
        )}

        {mediaType === "document" && (
          url ? (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className={cn(
                "mb-1.5 flex items-center gap-2 rounded-lg border px-2 py-1.5 transition-colors",
                outgoing
                  ? "border-white/20 bg-white/10 hover:bg-white/15"
                  : "border-slate-200 bg-slate-50 hover:bg-slate-100",
              )}
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[10px] font-semibold">{filename ?? "Document"}</span>
                <span className={cn("text-[9px]", outgoing ? "text-white/65" : "text-slate-500")}>
                  {message.mediaMimeType ?? "Document"}{message.mediaSize ? ` · ${formatFileSize(message.mediaSize)}` : ""}
                </span>
              </span>
              <Download className="h-3.5 w-3.5 shrink-0" />
            </a>
          ) : (
            <MediaUnavailable
              label={filename ?? "Document"}
              status={message.mediaStatus}
              error={message.mediaError}
              outgoing={outgoing}
            />
          )
        )}

        {isLocation && (
          <a
            href={hasLocation ? `https://www.google.com/maps?q=${latitude},${longitude}` : undefined}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "mb-1.5 flex items-start gap-2 rounded-lg border px-2 py-1.5",
              outgoing
                ? "border-white/20 bg-white/10 hover:bg-white/15"
                : "border-slate-200 bg-slate-50 hover:bg-slate-100",
            )}
          >
            <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[10px] font-semibold">
                {typeof content.name === "string" && content.name ? content.name : "Shared location"}
              </span>
              <span className={cn("block truncate text-[9px]", outgoing ? "text-white/65" : "text-slate-500")}>
                {typeof content.address === "string" && content.address
                  ? content.address
                  : hasLocation
                    ? `${latitude}, ${longitude}`
                    : "Location details unavailable"}
              </span>
            </span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        )}

        {message.body && !isLocation && (
          <p className="whitespace-pre-wrap break-words leading-relaxed">{message.body}</p>
        )}

        <div
          className={cn(
            "mt-1 flex items-center justify-end gap-1 text-[9px]",
            outgoing ? "text-white/65" : "text-slate-400",
          )}
        >
          <span>{formatMessageTime(message.at)}</span>
          {message.status && message.status !== "received" && (
            <StatusIndicator status={message.status} outgoing={outgoing} />
          )}
          {outgoing && message.status === "failed" && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="ml-0.5 inline-flex items-center gap-0.5 rounded px-1 py-0.5 font-semibold text-white/90 underline-offset-2 hover:bg-white/10 hover:underline"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Retry
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function MediaUnavailable({
  label,
  status,
  error,
  outgoing,
}: {
  label: string;
  status?: string | null;
  error?: string | null;
  outgoing: boolean;
}) {
  const pending = status === "pending";
  return (
    <div
      className={cn(
        "mb-1.5 flex items-center gap-2 rounded-lg border px-2 py-1.5 text-[9px]",
        outgoing ? "border-white/20 bg-white/10 text-white/80" : "border-slate-200 bg-slate-50 text-slate-600",
      )}
    >
      {pending
        ? <LoaderCircle className="h-3 w-3 shrink-0 animate-spin" />
        : <AlertCircle className="h-3 w-3 shrink-0" />}
      <span className="min-w-0 flex-1">
        {pending ? `Storing ${label.toLowerCase()}…` : `${label} unavailable${error ? ` (${error})` : ""}`}
      </span>
    </div>
  );
}

function StatusIndicator({ status, outgoing }: { status: Exclude<MessageStatus, "received">; outgoing: boolean }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span
      className={cn("inline-flex items-center gap-0.5", outgoing ? "text-white/65" : "text-slate-400")}
      title={meta.label}
    >
      <Icon className="h-2.5 w-2.5" />
      {meta.label}
    </span>
  );
}
