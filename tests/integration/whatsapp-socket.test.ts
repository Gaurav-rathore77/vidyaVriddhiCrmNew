import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { Server } from "socket.io";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import {
  configureWhatsAppSocket,
  type WhatsAppSocketAuth,
  type WhatsAppSocketLogger,
} from "@/lib/realtime/whatsapp-socket";
import { setWhatsAppIO } from "@/lib/realtime/whatsapp-io";
import {
  emitConversationUpdated,
  emitNewMessage,
} from "@/lib/realtime/whatsapp-emitter";
import { WHATSAPP_SOCKET_EVENTS } from "@/lib/realtime/whatsapp-event-types";

const CONVERSATION_A = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_B = "22222222-2222-4222-8222-222222222222";

const silentLogger: WhatsAppSocketLogger = {
  info() {},
  warn() {},
  error() {},
};

function waitFor<T = unknown>(
  socket: ClientSocket,
  event: string,
  timeoutMs = 2_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

function expectNoEvent(
  socket: ClientSocket,
  event: string,
  timeoutMs = 250,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, timeoutMs);
    const handler = () => {
      clearTimeout(timer);
      reject(new Error(`Unexpected event: ${event}`));
    };
    socket.once(event, handler);
  });
}

async function connect(url: string, token: string): Promise<ClientSocket> {
  const socket = createClient(url, {
    auth: { token },
    transports: ["websocket"],
    forceNew: true,
    autoConnect: false,
  });
  const connected = waitFor(socket, "connect");
  socket.connect();
  await connected;
  return socket;
}

function emitWithAck<T>(
  socket: ClientSocket,
  event: string,
  payload: unknown,
): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(2_000).emit(event, payload, (error: Error | null, response: T) => {
      if (error) reject(error);
      else resolve(response);
    });
  });
}

test("Socket.IO isolates tenants and authorizes conversation rooms", async () => {
  const httpServer = createServer();
  const io = new Server(httpServer, { path: "/socket.io" });

  const conversationTenants = new Map([
    [CONVERSATION_A, "org-a"],
    [CONVERSATION_B, "org-b"],
  ]);
  const authByToken: Record<string, WhatsAppSocketAuth> = {
    "token-a": { userId: "user-a", organizationId: "org-a", role: "owner" },
    "token-b": { userId: "user-b", organizationId: "org-b", role: "owner" },
  };

  configureWhatsAppSocket(io, {
    authenticate: async ({ token }) => {
      const auth = authByToken[token];
      if (!auth) throw new Error("Unauthorized");
      return auth;
    },
    canAccessConversation: async (auth, conversationId) =>
      conversationTenants.get(conversationId) === auth.organizationId,
    logger: silentLogger,
  });
  setWhatsAppIO(io);

  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  const port = (httpServer.address() as AddressInfo).port;
  const url = `http://localhost:${port}`;

  const clientA = await connect(url, "token-a");
  const clientB = await connect(url, "token-b");

  try {
    assert.deepEqual(
      await emitWithAck(clientA, "join_conversation", { conversationId: CONVERSATION_A }),
      { ok: true },
    );
    assert.deepEqual(
      await emitWithAck(clientB, "join_conversation", { conversationId: CONVERSATION_B }),
      { ok: true },
    );

    // Tenant A must not be able to join tenant B's conversation.
    assert.deepEqual(
      await emitWithAck(clientA, "join_conversation", { conversationId: CONVERSATION_B }),
      { ok: false, error: "FORBIDDEN" },
    );

    const receivedByA = waitFor(clientA, WHATSAPP_SOCKET_EVENTS.newMessage);
    const notReceivedByB = expectNoEvent(clientB, WHATSAPP_SOCKET_EVENTS.newMessage);
    emitNewMessage({
      organizationId: "org-a",
      conversationId: CONVERSATION_A,
      message: {
        id: "message-a",
        whatsappMessageId: "wamid.test.a",
        direction: "inbound",
        messageType: "text",
        content: { text: "Tenant A only" },
        mediaId: null,
        status: "received",
        messageTimestamp: "2026-12-24T10:00:00.000Z",
        errorDetails: null,
        senderUserId: null,
        createdAt: "2026-12-24T10:00:00.000Z",
      },
    });
    const newMessage = await receivedByA as { conversationId: string };
    assert.equal(newMessage.conversationId, CONVERSATION_A);
    await notReceivedByB;

    // Organization-room events are isolated too.
    const orgEventA = waitFor(clientA, WHATSAPP_SOCKET_EVENTS.conversationUpdated);
    const noOrgEventB = expectNoEvent(clientB, WHATSAPP_SOCKET_EVENTS.conversationUpdated);
    emitConversationUpdated({
      organizationId: "org-a",
      conversationId: CONVERSATION_A,
      unreadCount: 1,
    });
    await orgEventA;
    await noOrgEventB;

    // A socket may refresh its token, but it must never switch identity.
    const disconnected = waitFor(clientA, "disconnect");
    clientA.emit("refresh_auth", { token: "token-b" });
    await disconnected;
    assert.equal(clientA.connected, false);
  } finally {
    clientA.disconnect();
    clientB.disconnect();
    setWhatsAppIO(null);
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    if (httpServer.listening) {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    }
  }
});
