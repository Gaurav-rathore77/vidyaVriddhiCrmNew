// Server-only Socket.IO configuration for the WhatsApp Inbox.
import type { Server, Socket } from "socket.io";
import { z } from "zod";
import {
  conversationRoom,
  organizationRoom,
} from "@/lib/realtime/whatsapp-event-types";

export type WhatsAppSocketAuth = {
  userId: string;
  organizationId: string;
  role: string;
};

export type WhatsAppSocketLogger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

export type WhatsAppSocketDependencies = {
  /** Verifies the Supabase token and the organization membership. */
  authenticate: (input: {
    token: string;
    requestedOrganizationId: string | null;
  }) => Promise<WhatsAppSocketAuth>;
  /** Verifies that the conversation belongs to the authenticated tenant. */
  canAccessConversation: (
    auth: WhatsAppSocketAuth,
    conversationId: string,
  ) => Promise<boolean>;
  logger?: WhatsAppSocketLogger;
};

type JoinConversationAck =
  | { ok: true }
  | { ok: false; error: "INVALID_CONVERSATION" | "FORBIDDEN" };

const defaultLogger: WhatsAppSocketLogger = {
  info(event, fields) {
    console.info(JSON.stringify({ scope: "whatsapp-socket", level: "info", event, ...fields }));
  },
  warn(event, fields) {
    console.warn(JSON.stringify({ scope: "whatsapp-socket", level: "warn", event, ...fields }));
  },
  error(event, fields) {
    console.error(JSON.stringify({ scope: "whatsapp-socket", level: "error", event, ...fields }));
  },
};

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey !== name) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return null;
    }
  }
  return null;
}

function handshakeToken(socket: Socket): string | null {
  const auth: unknown = socket.handshake.auth;
  if (typeof auth === "object" && auth !== null && "token" in auth) {
    const token = auth.token;
    if (typeof token === "string" && token.trim()) return token.trim();
  }
  const header = socket.handshake.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    return header.slice("Bearer ".length).trim() || null;
  }
  return null;
}

export function configureWhatsAppSocket(
  io: Server,
  dependencies: WhatsAppSocketDependencies,
): void {
  const logger = dependencies.logger ?? defaultLogger;

  io.use(async (socket, next) => {
    try {
      const token = handshakeToken(socket);
      if (!token) return next(new Error("Unauthorized"));
      // The httpOnly active-workspace cookie is only a selector. authenticate()
      // re-checks the user's membership in the database before trusting it.
      const requestedOrganizationId = readCookie(
        socket.handshake.headers.cookie,
        "crm-active-organization",
      );
      const auth = await dependencies.authenticate({ token, requestedOrganizationId });
      socket.data.whatsappAuth = auth;
      return next();
    } catch {
      return next(new Error("Unauthorized"));
    }
  });

  io.on("connection", async (socket) => {
    const auth = socket.data.whatsappAuth as WhatsAppSocketAuth;
    await socket.join(organizationRoom(auth.organizationId));
    logger.info("socket_connected", {
      userId: auth.userId,
      organizationId: auth.organizationId,
      socketId: socket.id,
    });
    socket.emit("socket_ready", {
      userId: auth.userId,
      organizationId: auth.organizationId,
      role: auth.role,
    });

    socket.on(
      "join_conversation",
      async (payload: unknown, ack?: (result: JoinConversationAck) => void) => {
        const parsed = z.object({ conversationId: z.string().uuid() }).safeParse(payload);
        if (!parsed.success) {
          ack?.({ ok: false, error: "INVALID_CONVERSATION" });
          return;
        }
        const currentAuth = socket.data.whatsappAuth as WhatsAppSocketAuth;
        try {
          const allowed = await dependencies.canAccessConversation(
            currentAuth,
            parsed.data.conversationId,
          );
          if (!allowed) {
            logger.warn("conversation_join_denied", {
              userId: currentAuth.userId,
              organizationId: currentAuth.organizationId,
              conversationId: parsed.data.conversationId,
            });
            ack?.({ ok: false, error: "FORBIDDEN" });
            return;
          }
          for (const room of [...socket.rooms]) {
            if (room.startsWith("conversation:")) await socket.leave(room);
          }
          await socket.join(conversationRoom(parsed.data.conversationId));
          ack?.({ ok: true });
        } catch {
          ack?.({ ok: false, error: "FORBIDDEN" });
        }
      },
    );

    socket.on("leave_conversation", async (payload: unknown) => {
      const parsed = z.object({ conversationId: z.string().uuid() }).safeParse(payload);
      if (!parsed.success) return;
      await socket.leave(conversationRoom(parsed.data.conversationId));
    });

    socket.on("refresh_auth", async (payload: unknown) => {
      const parsed = z.object({ token: z.string().min(1).max(4096) }).safeParse(payload);
      if (!parsed.success) return;
      try {
        const requestedOrganizationId = readCookie(
          socket.handshake.headers.cookie,
          "crm-active-organization",
        );
        const nextAuth = await dependencies.authenticate({
          token: parsed.data.token,
          requestedOrganizationId,
        });
        const previous = socket.data.whatsappAuth as WhatsAppSocketAuth;
        if (nextAuth.userId !== previous.userId) {
          // Never let an existing socket switch identity and inherit rooms.
          socket.disconnect(true);
          return;
        }
        if (previous.organizationId !== nextAuth.organizationId) {
          for (const room of [...socket.rooms]) {
            if (room.startsWith("org:") || room.startsWith("conversation:")) {
              await socket.leave(room);
            }
          }
          await socket.join(organizationRoom(nextAuth.organizationId));
        }
        socket.data.whatsappAuth = nextAuth;
        logger.info("socket_auth_refreshed", {
          userId: nextAuth.userId,
          organizationId: nextAuth.organizationId,
        });
      } catch {
        socket.disconnect(true);
      }
    });

    socket.on("disconnect", (reason) => {
      const currentAuth = socket.data.whatsappAuth as WhatsAppSocketAuth;
      logger.info("socket_disconnected", {
        userId: currentAuth.userId,
        organizationId: currentAuth.organizationId,
        socketId: socket.id,
        reason,
      });
    });
  });
}
