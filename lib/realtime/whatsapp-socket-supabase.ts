// Server-only Supabase-backed authentication for the WhatsApp Socket.IO server.
import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "@/lib/supabase/config";
import type { WhatsAppSocketDependencies } from "@/lib/realtime/whatsapp-socket";

export function createWhatsAppSocketDependencies(): WhatsAppSocketDependencies {
  const config = getSupabaseConfig();
  if (!config) throw new Error("Supabase is not configured");
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceRoleKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for realtime");

  const authClient = createClient(config.url, config.anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const admin = createClient(config.url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  return {
    async authenticate({ token, requestedOrganizationId }) {
      const { data: { user }, error } = await authClient.auth.getUser(token);
      if (error || !user) throw new Error("Unauthorized");

      let membershipQuery = admin
        .from("organization_members")
        .select("organization_id, role")
        .eq("user_id", user.id);
      membershipQuery = requestedOrganizationId
        ? membershipQuery.eq("organization_id", requestedOrganizationId)
        : membershipQuery.order("created_at", { ascending: true }).limit(1);

      const { data: membership, error: membershipError } = await membershipQuery.maybeSingle();
      if (membershipError) throw membershipError;
      if (!membership) throw new Error("Forbidden");

      return {
        userId: user.id,
        organizationId: membership.organization_id,
        role: membership.role,
      };
    },

    async canAccessConversation(auth, conversationId) {
      const { data, error } = await admin
        .from("whatsapp_conversations")
        .select("id")
        .eq("id", conversationId)
        .eq("organization_id", auth.organizationId)
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },
  };
}
