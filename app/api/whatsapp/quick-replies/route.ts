import { z } from "zod";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  title: z.string().trim().min(1).max(80),
  shortcut: z.string().trim().max(40).optional().nullable(),
  body: z.string().trim().min(1).max(2000),
  category: z.string().trim().max(40).optional().nullable(),
});

export async function GET() {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const { data, error } = await auth.supabase
    .from("whatsapp_quick_replies")
    .select("id,title,shortcut,body,category,is_active,created_at")
    .eq("organization_id", auth.organization.organizationId)
    .eq("is_active", true)
    .order("title");
  if (error) return Response.json({ error: "Could not load quick replies." }, { status: 500 });
  return Response.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const body = await request.json().catch(() => ({}));
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid quick reply.", details: parsed.error.flatten() }, { status: 400 });
  const { data, error } = await auth.supabase.from("whatsapp_quick_replies").insert({
    organization_id: auth.organization.organizationId,
    title: parsed.data.title,
    shortcut: parsed.data.shortcut || null,
    body: parsed.data.body,
    category: parsed.data.category || null,
    created_by: auth.user.id,
  }).select("id,title,shortcut,body,category,is_active,created_at").single();
  if (error) return Response.json({ error: "Could not create quick reply." }, { status: 500 });
  return Response.json({ data }, { status: 201 });
}

export async function DELETE(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id || !z.string().uuid().safeParse(id).success) return Response.json({ error: "Valid id required." }, { status: 400 });
  const isAdmin = auth.organization.role === "owner" || auth.organization.role === "admin";
  let q = auth.supabase.from("whatsapp_quick_replies").delete().eq("id", id).eq("organization_id", auth.organization.organizationId);
  if (!isAdmin) q = q.eq("created_by", auth.user.id);
  const { error } = await q;
  if (error) return Response.json({ error: "Could not delete quick reply." }, { status: 500 });
  return Response.json({ ok: true });
}
