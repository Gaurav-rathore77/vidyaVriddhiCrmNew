import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;

  const { data, error } = await auth.supabase
    .from("whatsapp_accounts")
    .select("id, business_account_id, phone_number_id, display_phone_number, verified_name, connection_status, token_expires_at, created_at, updated_at")
    .eq("organization_id", auth.organization.organizationId)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to load WhatsApp accounts.", error);
    return Response.json({ error: "Could not load WhatsApp accounts." }, { status: 500 });
  }

  return Response.json({ data: data ?? [] });
}
