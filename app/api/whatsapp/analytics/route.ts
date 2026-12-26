import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;
  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from") || new Date(Date.now() - 30 * 86400000).toISOString();
  const to = searchParams.get("to") || new Date().toISOString();
  const orgId = auth.organization.organizationId;

  const [messagesRes, convRes] = await Promise.all([
    auth.supabase.from("whatsapp_messages").select("id,direction,status,sender_user_id,message_timestamp").eq("organization_id", orgId).gte("message_timestamp", from).lte("message_timestamp", to).limit(5000),
    auth.supabase.from("whatsapp_conversations").select("id,assigned_user_id,status,unread_count").eq("organization_id", orgId).limit(5000),
  ]);
  if (messagesRes.error || convRes.error) return Response.json({ error: "Could not load analytics." }, { status: 500 });

  const messages = messagesRes.data ?? [];
  const conversations = convRes.data ?? [];
  const sent = messages.filter((m) => m.direction === "outbound").length;
  const delivered = messages.filter((m) => m.status === "delivered" || m.status === "read").length;
  const read = messages.filter((m) => m.status === "read").length;
  const failed = messages.filter((m) => m.status === "failed").length;
  const inbound = messages.filter((m) => m.direction === "inbound").length;

  const byCounselor: Record<string, { sent: number; conversations: number }> = {};
  for (const m of messages) {
    if (m.direction === "outbound" && m.sender_user_id) {
      byCounselor[m.sender_user_id] = byCounselor[m.sender_user_id] || { sent: 0, conversations: 0 };
      byCounselor[m.sender_user_id].sent++;
    }
  }
  for (const c of conversations) {
    if (c.assigned_user_id) {
      byCounselor[c.assigned_user_id] = byCounselor[c.assigned_user_id] || { sent: 0, conversations: 0 };
      byCounselor[c.assigned_user_id].conversations++;
    }
  }

  return Response.json({
    data: {
      sent,
      delivered,
      read,
      failed,
      inbound,
      totalConversations: conversations.length,
      openConversations: conversations.filter((c) => c.status === "open").length,
      unreadConversations: conversations.filter((c) => (c.unread_count ?? 0) > 0).length,
      byCounselor,
    },
  });
}
