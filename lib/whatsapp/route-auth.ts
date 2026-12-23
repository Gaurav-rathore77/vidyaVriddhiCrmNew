import { getActiveOrganization } from "@/lib/crm/server-organization";
import { createClient } from "@/lib/supabase/server";

/** Shared authentication + active-tenant resolution for WhatsApp API routes. */
export async function getWhatsAppRouteAuth() {
  const supabase = await createClient();
  if (!supabase) {
    return {
      response: Response.json(
        { error: "Supabase is not configured.", code: "SUPABASE_NOT_CONFIGURED" },
        { status: 503 },
      ),
    };
  }

  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return {
      response: Response.json(
        { error: "Sign in to access the WhatsApp Inbox.", code: "UNAUTHENTICATED" },
        { status: 401 },
      ),
    };
  }

  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) {
    return {
      response: Response.json(
        { error: active.error, code: active.code },
        { status: active.status },
      ),
    };
  }

  return { supabase, user, organization: active.organization };
}
