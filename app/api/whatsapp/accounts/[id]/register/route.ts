import { z } from "zod";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { isAllowedEmbeddedSignupOrigin } from "@/lib/whatsapp/onboarding-security";
import { createWhatsAppService } from "@/lib/whatsapp/service";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ pin: z.string().regex(/^\d{6}$/) }).strict();

/** Registers a connected Cloud API phone number with a 6-digit PIN. */
export async function POST(
  request: Request,
  context: RouteContext<"/api/whatsapp/accounts/[id]/register">,
) {
  if (!isAllowedEmbeddedSignupOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  if (auth.organization.role !== "owner" && auth.organization.role !== "admin") {
    return Response.json({ error: "Only workspace owners and admins can register WhatsApp numbers." }, { status: 403 });
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "A valid WhatsApp account id is required." }, { status: 400 });
  }
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const validation = bodySchema.safeParse(input);
  if (!validation.success) {
    return Response.json({ error: "Enter a 6-digit WhatsApp registration PIN." }, { status: 400 });
  }

  const organizationId = auth.organization.organizationId;
  try {
    const service = createWhatsAppService();
    await service.registerPhoneNumber({
      organizationId,
      accountId: id,
      pin: validation.data.pin,
    });
    const admin = createWhatsAppAdminClient();
    const { error } = await admin
      .from("whatsapp_accounts")
      .update({ connection_status: "connected" })
      .eq("id", id)
      .eq("organization_id", organizationId);
    if (error) {
      console.error("The phone registered but its CRM status could not be updated.", error);
    }
    return Response.json({ success: true, connectionStatus: "connected" });
  } catch (error) {
    return whatsAppErrorResponse(error);
  }
}
