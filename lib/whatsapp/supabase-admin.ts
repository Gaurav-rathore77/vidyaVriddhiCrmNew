// Server-only Supabase client for WhatsApp credential and webhook writes.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { WhatsAppConfigurationError } from "@/lib/whatsapp/errors";

export function createWhatsAppAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    throw new WhatsAppConfigurationError(
      "WhatsApp backend services need NEXT_PUBLIC_SUPABASE_URL and the server-only SUPABASE_SERVICE_ROLE_KEY.",
    );
  }
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
