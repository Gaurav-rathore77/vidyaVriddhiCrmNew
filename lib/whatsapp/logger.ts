type LogLevel = "info" | "warn" | "error";
type LogValue = string | number | boolean | null | undefined;
type LogFields = Record<string, LogValue>;

function emit(level: LogLevel, event: string, fields: LogFields = {}) {
  const entry = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    scope: "whatsapp",
    event,
    ...fields,
  });
  if (level === "error") console.error(entry);
  else if (level === "warn") console.warn(entry);
  else console.info(entry);
}

/**
 * Structured logs only. Callers must pass IDs, status codes and durations,
 * never access tokens, message bodies or raw Graph API responses.
 */
export const whatsappLogger = {
  info(event: string, fields?: LogFields) {
    emit("info", event, fields);
  },
  warn(event: string, fields?: LogFields) {
    emit("warn", event, fields);
  },
  error(event: string, fields?: LogFields) {
    emit("error", event, fields);
  },
};

export type WhatsAppLogger = typeof whatsappLogger;
