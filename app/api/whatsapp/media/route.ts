import { z } from "zod";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { createSignedWhatsAppMediaUrl } from "@/lib/whatsapp/media-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const { searchParams } = new URL(request.url);
  const conversationId = searchParams.get("conversationId");
  const type = searchParams.get("type"); // image|video|audio|document
  const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 50)));

  let q = auth.supabase
    .from("whatsapp_messages")
    .select("id,conversation_id,message_type,media_storage_path,media_mime_type,media_filename,media_size,media_status,message_timestamp,direction")
    .eq("organization_id", auth.organization.organizationId)
    .not("media_storage_path", "is", null)
    .order("message_timestamp", { ascending: false })
    .limit(limit);

  if (conversationId && z.string().uuid().safeParse(conversationId).success) q = q.eq("conversation_id", conversationId);
  if (type && ["image","video","audio","document"].includes(type)) q = q.eq("message_type", type);

  const { data, error } = await q;
  if (error) return Response.json({ error: "Could not load media." }, { status: 500 });

  const items = await Promise.all((data ?? []).map(async (row) => {
    const signedUrl = row.media_storage_path
      ? await createSignedWhatsAppMediaUrl(auth.supabase, { path: row.media_storage_path }).catch(() => null)
      : null;
    return { ...row, signedUrl };
  }));

  return Response.json({ data: items });
}
