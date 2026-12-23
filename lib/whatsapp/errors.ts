export type WhatsAppApiErrorOptions = {
  code: string;
  httpStatus?: number;
  metaCode?: number | string;
  metaSubcode?: number | string;
  metaType?: string;
  fbtraceId?: string;
  transient?: boolean;
  retryAfterMs?: number;
  details?: string;
  cause?: unknown;
};

/**
 * A safe, structured error for Graph API and configuration failures.
 * Never put an access token or raw request body in `message` or `details`.
 */
export class WhatsAppApiError extends Error {
  readonly code: string;
  readonly httpStatus?: number;
  readonly metaCode?: number | string;
  readonly metaSubcode?: number | string;
  readonly metaType?: string;
  readonly fbtraceId?: string;
  readonly transient: boolean;
  readonly retryAfterMs?: number;
  readonly details?: string;
  readonly cause?: unknown;

  constructor(message: string, options: WhatsAppApiErrorOptions) {
    super(message);
    this.name = "WhatsAppApiError";
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.metaCode = options.metaCode;
    this.metaSubcode = options.metaSubcode;
    this.metaType = options.metaType;
    this.fbtraceId = options.fbtraceId;
    this.transient = options.transient ?? false;
    this.retryAfterMs = options.retryAfterMs;
    this.details = options.details;
    this.cause = options.cause;
  }

  /** Safe to return to an authenticated CRM caller. */
  toSafeJSON() {
    return {
      code: this.code,
      message: this.message,
      httpStatus: this.httpStatus,
      metaCode: this.metaCode,
      metaSubcode: this.metaSubcode,
      metaType: this.metaType,
      fbtraceId: this.fbtraceId,
      transient: this.transient,
    };
  }
}

export class WhatsAppConfigurationError extends WhatsAppApiError {
  constructor(message: string) {
    super(message, { code: "WHATSAPP_NOT_CONFIGURED", transient: false });
    this.name = "WhatsAppConfigurationError";
  }
}
