import type { NextRequest } from "next/server";
import { z } from "zod";
import { getActiveOrganization } from "@/lib/crm/server-organization";
import { createClient } from "@/lib/supabase/server";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";
import { createWhatsAppService } from "@/lib/whatsapp/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: NextRequest,
  context: RouteContext<"/api/whatsapp/accounts/[id]/validate">,
) {
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "A valid WhatsApp account id is required." }, { status: 400 });
  }

  const supabase = await createClient();
  if (!supabase) {
    return Response.json(
      { error: "Supabase is not configured.", code: "SUPABASE_NOT_CONFIGURED" },
      { status: 503 },
    );
  }
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return Response.json({ error: "Sign in to validate WhatsApp accounts.", code: "UNAUTHENTICATED" }, { status: 401 });
  }
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) {
    return Response.json({ error: active.error, code: active.code }, { status: active.status });
  }
  if (active.organization.role !== "owner" && active.organization.role !== "admin") {
    return Response.json(
      { error: "Only workspace owners and admins can validate WhatsApp connections." },
      { status: 403 },
    );
  }

  try {
    const service = createWhatsAppService();
    const result = await service.validateAccountConnection({
      organizationId: active.organization.organizationId,
      accountId: id,
    });
    return Response.json({ data: result });
  } catch (error) {
    return whatsAppErrorResponse(error);
  }
}
