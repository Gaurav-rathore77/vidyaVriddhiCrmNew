import type { NextRequest } from "next/server";
import { z } from "zod";
import { getActiveOrganization } from "@/lib/crm/server-organization";
import { createClient } from "@/lib/supabase/server";
import { SupabaseWhatsAppAccountStore } from "@/lib/whatsapp/account-store";
import { getWhatsAppConfig } from "@/lib/whatsapp/config";
import { decryptAccessToken } from "@/lib/whatsapp/crypto";
import { unsubscribeAppFromWaba } from "@/lib/whatsapp/embedded-signup";
import { whatsAppErrorResponse } from "@/lib/whatsapp/http";
import { isAllowedEmbeddedSignupOrigin } from "@/lib/whatsapp/onboarding-security";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { createWhatsAppService } from "@/lib/whatsapp/service";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: RouteContext<"/api/whatsapp/accounts/[id]">,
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
    return Response.json({ error: "Sign in to view WhatsApp accounts.", code: "UNAUTHENTICATED" }, { status: 401 });
  }
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) {
    return Response.json({ error: active.error, code: active.code }, { status: active.status });
  }

  try {
    const service = createWhatsAppService();
    const details = await service.getAccountDetails({
      organizationId: active.organization.organizationId,
      accountId: id,
    });
    return Response.json({ data: details });
  } catch (error) {
    return whatsAppErrorResponse(error);
  }
}

/** Soft-disconnects a number while preserving its conversation history. */
export async function DELETE(
  request: NextRequest,
  context: RouteContext<"/api/whatsapp/accounts/[id]">,
) {
  if (!isAllowedEmbeddedSignupOrigin(request)) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  if (auth.organization.role !== "owner" && auth.organization.role !== "admin") {
    return Response.json({ error: "Only workspace owners and admins can disconnect WhatsApp numbers." }, { status: 403 });
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "A valid WhatsApp account id is required." }, { status: 400 });
  }
  const organizationId = auth.organization.organizationId;
  const { data: account, error: accountError } = await auth.supabase
    .from("whatsapp_accounts")
    .select("id, business_account_id, connection_status")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle<{ id: string; business_account_id: string; connection_status: string }>();
  if (accountError) {
    console.error("Failed to verify the WhatsApp account for disconnect.", accountError);
    return Response.json({ error: "Could not verify the WhatsApp account." }, { status: 500 });
  }
  if (!account) {
    return Response.json({ error: "WhatsApp account not found." }, { status: 404 });
  }

  let accessToken: string | null = null;
  try {
    const stored = await new SupabaseWhatsAppAccountStore().findById(organizationId, id);
    if (stored?.accessTokenCiphertext && stored.accessTokenIv && stored.accessTokenTag) {
      accessToken = decryptAccessToken(
        {
          ciphertext: stored.accessTokenCiphertext,
          iv: stored.accessTokenIv,
          tag: stored.accessTokenTag,
        },
        getWhatsAppConfig().credentialEncryptionKey,
      );
    }
  } catch (error) {
    console.warn(
      "Could not load the WhatsApp token for webhook unsubscription.",
      error instanceof Error ? error.message : "unknown",
    );
  }

  const admin = createWhatsAppAdminClient();
  const { count, error: countError } = await admin
    .from("whatsapp_accounts")
    .select("id", { count: "exact", head: true })
    .eq("business_account_id", account.business_account_id)
    .neq("id", id)
    .neq("connection_status", "disconnected");
  if (countError) {
    console.warn("Could not check other numbers on the WhatsApp WABA.", countError.message);
  } else if ((count ?? 0) === 0 && accessToken) {
    try {
      await unsubscribeAppFromWaba({
        organizationId,
        wabaId: account.business_account_id,
        accessToken,
      });
    } catch (error) {
      console.warn(
        "Could not unsubscribe the app from the WABA webhook.",
        error instanceof Error ? error.message : "unknown",
      );
    }
  }

  const { error: updateError } = await admin
    .from("whatsapp_accounts")
    .update({
      connection_status: "disconnected",
      access_token_ciphertext: null,
      access_token_iv: null,
      access_token_tag: null,
      token_expires_at: null,
    })
    .eq("id", id)
    .eq("organization_id", organizationId);
  if (updateError) {
    console.error("Failed to disconnect the WhatsApp account.", updateError);
    return Response.json({ error: "Could not disconnect the WhatsApp account." }, { status: 500 });
  }

  return Response.json({ success: true, connectionStatus: "disconnected" });
}
