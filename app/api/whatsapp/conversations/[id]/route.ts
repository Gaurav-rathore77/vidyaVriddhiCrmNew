import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  CONVERSATION_SELECT,
  mapConversation,
  type ConversationRow,
} from "@/lib/inbox/server-data";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";
import { createWhatsAppAdminClient } from "@/lib/whatsapp/supabase-admin";
import { getConversationPermissions } from "@/lib/whatsapp/conversation-permissions";
import { emitConversationUpdated, emitUnreadCountUpdated } from "@/lib/realtime/whatsapp-emitter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateSchema = z.object({
  assignedUserId: z.string().uuid().nullable().optional(),
  status: z.enum(["open", "pending", "closed"]).optional(),
  markRead: z.boolean().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
}).strict().refine(
  (value) => value.assignedUserId !== undefined || value.status !== undefined || value.markRead === true || value.tags !== undefined,
  { message: "At least one conversation update is required." },
);

export async function PATCH(
  request: NextRequest,
  context: RouteContext<"/api/whatsapp/conversations/[id]">,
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
  const validation = updateSchema.safeParse(input);
  if (!validation.success) {
    return Response.json(
      { error: "Please check the conversation update.", details: validation.error.flatten() },
      { status: 400 },
    );
  }
  const body = validation.data;
  const organizationId = auth.organization.organizationId;

  const { data: existing, error: existingError } = await auth.supabase
    .from("whatsapp_conversations")
    .select("id, assigned_user_id")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle<{ id: string; assigned_user_id: string | null }>();
  if (existingError) {
    console.error("Failed to verify the WhatsApp conversation.", existingError);
    return Response.json({ error: "Could not verify the WhatsApp conversation." }, { status: 500 });
  }
  if (!existing) {
    return Response.json({ error: "WhatsApp conversation not found." }, { status: 404 });
  }

  const permissions = getConversationPermissions({
    role: auth.organization.role,
    userId: auth.user.id,
    assignedUserId: existing.assigned_user_id,
  });

  if (body.assignedUserId !== undefined) {
    const target = body.assignedUserId;
    const allowed = target === auth.user.id
      ? permissions.canAssignSelf
      : target === null
        ? permissions.canUnassign
        : permissions.canAssignOthers;
    if (!allowed) {
      return Response.json(
        { error: "You are not allowed to reassign this conversation." },
        { status: 403 },
      );
    }
  }

  if (body.status !== undefined && !permissions.canChangeStatus) {
    return Response.json(
      { error: "Only the assigned sales executive or a workspace admin can change this conversation status." },
      { status: 403 },
    );
  }

  if (body.tags !== undefined && !permissions.canChangeStatus && !permissions.canAssignSelf && !permissions.canAssignOthers) {
    return Response.json({ error: "You are not allowed to update this conversation." }, { status: 403 });
  }

  if (body.assignedUserId) {
    const admin = createWhatsAppAdminClient();
    const { data: member, error: memberError } = await admin
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", organizationId)
      .eq("user_id", body.assignedUserId)
      .maybeSingle<{ user_id: string }>();
    if (memberError) {
      console.error("Failed to verify the assignee.", memberError);
      return Response.json({ error: "Could not verify the assignee." }, { status: 500 });
    }
    if (!member) {
      return Response.json({ error: "The assignee is not a member of this workspace." }, { status: 400 });
    }
  }

  const update: Record<string, unknown> = {};
  if (body.assignedUserId !== undefined) {
    update.assigned_user_id = body.assignedUserId;
    update.assigned_at = body.assignedUserId ? new Date().toISOString() : null;
  }
  if (body.status !== undefined) {
    update.status = body.status;
    update.closed_at = body.status === "closed" ? new Date().toISOString() : null;
  }
  if (body.markRead) update.unread_count = 0;
  if (body.tags !== undefined) update.tags = Array.from(new Set(body.tags.map((t) => t.trim()).filter(Boolean))).slice(0, 20);

  const { data, error } = await auth.supabase
    .from("whatsapp_conversations")
    .update(update)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select(CONVERSATION_SELECT)
    .single();
  if (error) {
    console.error("Failed to update the WhatsApp conversation.", error);
    return Response.json({ error: "Could not update the WhatsApp conversation." }, { status: 500 });
  }

  const mapped = mapConversation(data as unknown as ConversationRow);
  emitConversationUpdated({
    organizationId,
    conversationId: mapped.id,
    status: mapped.status,
    assignedUserId: mapped.assignedUserId,
    lastMessageAt: mapped.lastMessageAt,
    lastMessagePreview: mapped.lastMessagePreview,
    lastMessageDirection: mapped.lastMessageDirection,
    unreadCount: mapped.unreadCount,
  });
  if (body.markRead) {
    emitUnreadCountUpdated({
      organizationId,
      conversationId: mapped.id,
      unreadCount: mapped.unreadCount,
    });
  }

  return Response.json({ data: mapped });
}
