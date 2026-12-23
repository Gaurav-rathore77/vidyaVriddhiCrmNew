import { z } from "zod";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Meta-synced templates for a connected WhatsApp phone number. */
export async function GET(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;

  const accountId = new URL(request.url).searchParams.get("accountId") ?? "";
  if (!z.string().uuid().safeParse(accountId).success) {
    return Response.json({ error: "A valid WhatsApp account id is required." }, { status: 400 });
  }

  const { data: account, error: accountError } = await auth.supabase
    .from("whatsapp_accounts")
    .select("id")
    .eq("id", accountId)
    .eq("organization_id", auth.organization.organizationId)
    .maybeSingle<{ id: string }>();
  if (accountError) {
    console.error("Failed to verify the WhatsApp account for templates.", accountError);
    return Response.json({ error: "Could not verify the WhatsApp account." }, { status: 500 });
  }
  if (!account) {
    return Response.json({ error: "WhatsApp account not found." }, { status: 404 });
  }

  const { data, error } = await auth.supabase
    .from("whatsapp_templates")
    .select("id, meta_template_id, template_name, language, category, approval_status, components, quality_score, rejected_reason, last_synced_at, updated_at")
    .eq("organization_id", auth.organization.organizationId)
    .eq("whatsapp_account_id", accountId)
    .order("template_name", { ascending: true });

  if (error) {
    console.error("Failed to load WhatsApp templates.", error);
    return Response.json({ error: "Could not load WhatsApp templates." }, { status: 500 });
  }

  return Response.json({ data: data ?? [] });
}
