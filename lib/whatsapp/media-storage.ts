// Server-only WhatsApp media storage helpers.
import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeFileName, WhatsAppMediaError } from "@/lib/whatsapp/media";

export const WHATSAPP_MEDIA_BUCKET = "whatsapp-media";

function pathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "");
}

export function whatsAppMediaPath(input: {
  organizationId: string;
  direction: "incoming" | "outgoing";
  conversationId: string;
  messageId: string;
  fileName: string;
}): string {
  return [
    pathSegment(input.organizationId),
    input.direction,
    pathSegment(input.conversationId),
    pathSegment(input.messageId),
    sanitizeFileName(input.fileName),
  ].join("/");
}

export async function uploadWhatsAppMedia(
  admin: SupabaseClient,
  input: { path: string; bytes: Uint8Array; mimeType: string },
): Promise<void> {
  const { error } = await admin.storage
    .from(WHATSAPP_MEDIA_BUCKET)
    .upload(input.path, input.bytes, {
      contentType: input.mimeType,
      upsert: false,
      cacheControl: "3600",
    });
  if (error) {
    throw new WhatsAppMediaError("MEDIA_STORAGE_FAILED", error.message);
  }
}

/** Creates a short-lived URL. The Meta media URL and access token are never used here. */
export async function createSignedWhatsAppMediaUrl(
  supabase: SupabaseClient,
  input: { path: string; download?: string; expiresInSeconds?: number },
): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(WHATSAPP_MEDIA_BUCKET)
    .createSignedUrl(
      input.path,
      input.expiresInSeconds ?? 300,
      input.download ? { download: input.download } : undefined,
    );
  if (error) {
    console.error("Failed to create a WhatsApp media signed URL.", error.message);
    return null;
  }
  return data.signedUrl;
}
