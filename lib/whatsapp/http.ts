import { WhatsAppApiError, WhatsAppConfigurationError } from "@/lib/whatsapp/errors";

/** Converts WhatsApp backend errors to safe HTTP responses. */
export function whatsAppErrorResponse(error: unknown): Response {
  if (error instanceof WhatsAppConfigurationError) {
    return Response.json(error.toSafeJSON(), { status: 503 });
  }
  if (error instanceof WhatsAppApiError) {
    const status = error.httpStatus === 429
      ? 429
      : error.httpStatus && error.httpStatus >= 400 && error.httpStatus < 500
        ? error.httpStatus
        : 502;
    return Response.json(error.toSafeJSON(), { status });
  }
  console.error("Unexpected WhatsApp backend failure.", error);
  return Response.json(
    { error: "The WhatsApp request could not be completed.", code: "WHATSAPP_REQUEST_FAILED" },
    { status: 500 },
  );
}
