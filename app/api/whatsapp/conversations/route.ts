import { z } from "zod";
import {
  CONVERSATION_SELECT,
  mapConversation,
  type ConversationRow,
} from "@/lib/inbox/server-data";
import { getWhatsAppRouteAuth } from "@/lib/whatsapp/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function boundedInt(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export async function GET(request: Request) {
  const auth = await getWhatsAppRouteAuth();
  if ("response" in auth) return auth.response;

  const organizationId = auth.organization.organizationId;
  const url = new URL(request.url);
  const view = url.searchParams.get("view") ?? "all";
  const status = url.searchParams.get("status") ?? "all";
  const search = (url.searchParams.get("search") ?? "").trim().slice(0, 120);
  const limit = boundedInt(url.searchParams.get("limit"), 50, 1, 100);
  const offset = boundedInt(url.searchParams.get("offset"), 0, 0, 1_000_000);

  const baseCount = () => auth.supabase
    .from("whatsapp_conversations")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId);

  const [allCount, unreadCount, mineCount, unassignedCount, closedCount] = await Promise.all([
    baseCount(),
    baseCount().gt("unread_count", 0),
    baseCount().eq("assigned_user_id", auth.user.id),
    baseCount().is("assigned_user_id", null).neq("status", "closed"),
    baseCount().eq("status", "closed"),
  ]);
  const countError = [allCount, unreadCount, mineCount, unassignedCount, closedCount]
    .find((result) => result.error)?.error;
  if (countError) {
    console.error("Failed to count WhatsApp conversations.", countError);
    return Response.json({ error: "Could not load WhatsApp Inbox counts." }, { status: 500 });
  }

  let query = auth.supabase
    .from("whatsapp_conversations")
    .select(CONVERSATION_SELECT)
    .eq("organization_id", organizationId);

  if (view === "unread") query = query.gt("unread_count", 0);
  else if (view === "mine") query = query.eq("assigned_user_id", auth.user.id);
  else if (view === "unassigned") query = query.is("assigned_user_id", null).neq("status", "closed");
  else if (view === "closed") query = query.eq("status", "closed");

  if (status === "open" || status === "pending" || status === "closed") {
    query = query.eq("status", status);
  }

  const assignedUserId = url.searchParams.get("assignedUserId");
  if (assignedUserId === "unassigned") {
    query = query.is("assigned_user_id", null);
  } else if (assignedUserId && z.string().uuid().safeParse(assignedUserId).success) {
    query = query.eq("assigned_user_id", assignedUserId);
  }

  const accountId = url.searchParams.get("accountId");
  if (accountId && z.string().uuid().safeParse(accountId).success) {
    query = query.eq("whatsapp_account_id", accountId);
  }
  const tag = (url.searchParams.get("tag") ?? "").trim().slice(0, 40);
  if (tag) {
    query = query.contains("tags", [tag]);
  }

  if (search) {
    const safe = search.replace(/[%_,().*]/g, " ").replace(/\s+/g, " ").trim();
    if (safe) {
      const { data: matchedContacts, error: contactSearchError } = await auth.supabase
        .from("whatsapp_contacts")
        .select("id")
        .eq("organization_id", organizationId)
        .or(`name.ilike.%${safe}%,phone_number.ilike.%${safe}%,wa_id.ilike.%${safe}%`)
        .limit(200);
      if (contactSearchError) {
        console.error("Failed to search WhatsApp contacts.", contactSearchError);
        return Response.json({ error: "Could not search WhatsApp conversations." }, { status: 500 });
      }
      const contactIds = (matchedContacts ?? []).map((contact) => contact.id);
      const conditions = [`last_message_preview.ilike.%${safe}%`];
      if (contactIds.length > 0) conditions.push(`contact_id.in.(${contactIds.join(",")})`);
      query = query.or(conditions.join(","));
    }
  }

  const { data, error } = await query
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit);

  if (error) {
    console.error("Failed to load WhatsApp conversations.", error);
    return Response.json({ error: "Could not load WhatsApp conversations." }, { status: 500 });
  }

  const rows = (data ?? []) as unknown as ConversationRow[];
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);

  return Response.json({
    organizationId,
    currentUserId: auth.user.id,
    viewer: {
      userId: auth.user.id,
      role: auth.organization.role,
      canManageAll: auth.organization.role === "owner" || auth.organization.role === "admin",
    },
    data: page.map(mapConversation),
    counts: {
      all: allCount.count ?? 0,
      unread: unreadCount.count ?? 0,
      mine: mineCount.count ?? 0,
      unassigned: unassignedCount.count ?? 0,
      closed: closedCount.count ?? 0,
    },
    hasMore,
    nextOffset: hasMore ? offset + limit : null,
    limit,
  });
}
