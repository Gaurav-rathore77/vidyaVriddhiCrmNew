import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type MemberRow = { user_id: string; role: "owner" | "admin" | "member" };

/** Workspace members available for conversation assignment. */
export async function GET() {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;

  const admin = createWhatsAppAdminClient();
  const { data: memberships, error } = await admin
    .from("organization_members")
    .select("user_id, role")
    .eq("organization_id", auth.organization.organizationId)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to load workspace members for WhatsApp assignment.", error);
    return Response.json({ error: "Could not load workspace members." }, { status: 500 });
  }

  const data = await Promise.all(
    ((memberships ?? []) as MemberRow[]).map(async (membership) => {
      const { data: userResult } = await admin.auth.admin.getUserById(membership.user_id);
      const user = userResult?.user;
      const fullName = typeof user?.user_metadata?.full_name === "string"
        ? user.user_metadata.full_name
        : typeof user?.user_metadata?.name === "string"
          ? user.user_metadata.name
          : null;
      return {
        id: membership.user_id,
        email: user?.email ?? "",
        name: fullName || user?.email || "Team member",
        role: membership.role,
      };
    }),
  );

  return Response.json({ data, currentUserId: auth.user.id });
}
