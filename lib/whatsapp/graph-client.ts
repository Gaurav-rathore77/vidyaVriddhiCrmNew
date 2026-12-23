// Server-only Graph API transport with timeouts, bounded retries and safe logs.
import { WhatsAppApiError } from "@/lib/whatsapp/errors";
import { whatsappLogger, type WhatsAppLogger } from "@/lib/whatsapp/logger";

type RetryMode = "safe" | "rate-limit-only";

type GraphRequestContext = {
  organizationId?: string;
  accountId?: string;
  phoneNumberId?: string;
};

export type GraphApiClientOptions = {
  accessToken: string;
  apiVersion: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: WhatsAppLogger;
  retryBaseDelayMs?: number;
  context: GraphRequestContext;
};

export type MetaErrorEnvelope = {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    fbtrace_id?: string;
    error_data?: { details?: string };
  };
};

type RequestOptions = {
  method: "GET" | "POST" | "DELETE";
  operation: string;
  path?: string;
  absoluteUrl?: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  responseType?: "json" | "binary";
  retryMode?: RetryMode;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 30_000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.min(Math.max(date - Date.now(), 0), 30_000);
  return undefined;
}

export function toGraphError(
  status: number,
  payload: MetaErrorEnvelope | null,
  retryAfterMs?: number,
): WhatsAppApiError {
  const meta = payload?.error;
  const transient = status === 429 || status >= 500;
  return new WhatsAppApiError(
    meta?.message ?? `WhatsApp Graph API request failed with HTTP ${status}.`,
    {
      code: status === 429 ? "RATE_LIMITED" : status >= 500 ? "META_SERVER_ERROR" : "META_API_ERROR",
      httpStatus: status,
      metaCode: meta?.code,
      metaSubcode: meta?.error_subcode,
      metaType: meta?.type,
      fbtraceId: meta?.fbtrace_id,
      transient,
      retryAfterMs,
      details: meta?.error_data?.details,
    },
  );
}

export class GraphApiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly logger: WhatsAppLogger;
  private readonly retryBaseDelayMs: number;

  constructor(private readonly options: GraphApiClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
    this.logger = options.logger ?? whatsappLogger;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 500;
  }

  getJson<T>(
    path: string,
    query: Record<string, string | number | boolean | undefined> | undefined,
    operation: string,
  ): Promise<T> {
    return this.request<T>({ method: "GET", path, query, operation, retryMode: "safe" });
  }

  postJson<T>(path: string, body: unknown, operation: string): Promise<T> {
    return this.request<T>({
      method: "POST",
      path,
      body,
      operation,
      retryMode: "rate-limit-only",
    });
  }

  postForm<T>(path: string, form: FormData, operation: string): Promise<T> {
    return this.request<T>({
      method: "POST",
      path,
      body: form,
      operation,
      retryMode: "rate-limit-only",
    });
  }

  deleteJson<T>(path: string, operation: string): Promise<T> {
    return this.request<T>({ method: "DELETE", path, operation, retryMode: "safe" });
  }

  getBinary(url: string, operation: string): Promise<Uint8Array> {
    if (!/^https:\/\//i.test(url)) {
      throw new WhatsAppApiError("WhatsApp media download URL must use HTTPS.", {
        code: "UNSAFE_MEDIA_URL",
      });
    }
    return this.request<Uint8Array>({
      method: "GET",
      absoluteUrl: url,
      operation,
      responseType: "binary",
      retryMode: "safe",
    });
  }

  private buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): string {
    const url = new URL(
      `${this.options.baseUrl}/${this.options.apiVersion}/${path.replace(/^\/+/, "")}`,
    );
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  private logFields(operation: string) {
    return {
      operation,
      organizationId: this.options.context.organizationId,
      accountId: this.options.context.accountId,
      phoneNumberId: this.options.context.phoneNumberId,
    };
  }

  private async request<T>(options: RequestOptions): Promise<T> {
    const url = options.absoluteUrl
      ?? this.buildUrl(options.path ?? "", options.query);
    let attempt = 0;

    while (true) {
      attempt += 1;
      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);

      try {
        let response: Response;
        const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
        try {
          response = await this.fetchImpl(url, {
            method: options.method,
            headers: {
              Authorization: `Bearer ${this.options.accessToken}`,
              Accept: options.responseType === "binary" ? "*/*" : "application/json",
              ...(options.body === undefined || isFormData
                ? {}
                : { "Content-Type": "application/json" }),
            },
            body: options.body === undefined
              ? undefined
              : isFormData
                ? options.body as FormData
                : JSON.stringify(options.body),
            signal: controller.signal,
            cache: "no-store",
          });
        } catch (cause) {
          const durationMs = Date.now() - startedAt;
          const timedOut = controller.signal.aborted;
          const error = new WhatsAppApiError(
            timedOut ? "WhatsApp request timed out." : "WhatsApp network request failed.",
            {
              code: timedOut ? "TIMEOUT" : "NETWORK_ERROR",
              transient: true,
              cause,
            },
          );
          const willRetry = attempt <= this.options.maxRetries && options.retryMode === "safe";
          this.logger.error("graph_request_error", {
            ...this.logFields(options.operation),
            attempt,
            durationMs,
            code: error.code,
            willRetry,
          });
          if (!willRetry) throw error;
          await this.sleepImpl(this.backoffMs(attempt));
          continue;
        }

        const durationMs = Date.now() - startedAt;
        if (response.ok) {
          const result = options.responseType === "binary"
            ? new Uint8Array(await response.arrayBuffer())
            : await this.readJson(response);
          this.logger.info("graph_request", {
            ...this.logFields(options.operation),
            attempt,
            status: response.status,
            durationMs,
          });
          return result as T;
        }

        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
        const errorPayload = await this.readErrorPayload(response);
        const error = toGraphError(response.status, errorPayload, retryAfterMs);
        const willRetry = attempt <= this.options.maxRetries && (
          error.httpStatus === 429 || (options.retryMode === "safe" && error.transient)
        );
        this.logger.warn("graph_request_failed", {
          ...this.logFields(options.operation),
          attempt,
          status: response.status,
          durationMs,
          metaCode: error.metaCode,
          metaSubcode: error.metaSubcode,
          willRetry,
        });
        if (!willRetry) throw error;
        await this.sleepImpl(this.backoffMs(attempt, retryAfterMs));
      } finally {
        clearTimeout(timer);
      }
    }
  }

  private async readJson(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (cause) {
      throw new WhatsAppApiError("Meta returned an invalid JSON response.", {
        code: "INVALID_RESPONSE",
        httpStatus: response.status,
        transient: true,
        cause,
      });
    }
  }

  private async readErrorPayload(response: Response): Promise<MetaErrorEnvelope | null> {
    const text = await response.text();
    if (!text) return null;
    try {
      const parsed: unknown = JSON.parse(text);
      return typeof parsed === "object" && parsed !== null ? parsed as MetaErrorEnvelope : null;
    } catch {
      return null;
    }
  }

  private backoffMs(attempt: number, retryAfterMs?: number): number {
    if (retryAfterMs !== undefined) return Math.min(retryAfterMs, 30_000);
    return Math.min(this.retryBaseDelayMs * 2 ** (attempt - 1), 8_000);
  }
}
