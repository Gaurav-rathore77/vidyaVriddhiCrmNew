import type { NextRequest } from "next/server";
import { z } from "zod";
import { mapNote, type NoteRow } from "@/lib/inbox/server-data";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noteSchema = z.object({
  content: z.string().trim().min(1).max(8000),
}).strict();

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/whatsapp/conversations/[id]/notes">,
) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "A valid conversation id is required." }, { status: 400 });
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const validation = noteSchema.safeParse(input);
  if (!validation.success) {
    return Response.json(
      { error: "Enter a note between 1 and 8000 characters." },
      { status: 400 },
    );
  }

  const organizationId = auth.organization.organizationId;
  const { data: conversation, error: conversationError } = await auth.supabase
    .from("whatsapp_conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle<{ id: string }>();
  if (conversationError) {
    console.error("Failed to verify the WhatsApp conversation for a note.", conversationError);
    return Response.json({ error: "Could not verify the WhatsApp conversation." }, { status: 500 });
  }
  if (!conversation) {
    return Response.json({ error: "WhatsApp conversation not found." }, { status: 404 });
  }

  const { data, error } = await auth.supabase
    .from("whatsapp_internal_notes")
    .insert({
      organization_id: organizationId,
      conversation_id: id,
      user_id: auth.user.id,
      content: validation.data.content,
    })
    .select("id, content, user_id, created_at")
    .single();
  if (error) {
    console.error("Failed to add the WhatsApp internal note.", error);
    return Response.json({ error: "Could not add the internal note." }, { status: 500 });
  }

  return Response.json({ data: mapNote(data as unknown as NoteRow) }, { status: 201 });
}
