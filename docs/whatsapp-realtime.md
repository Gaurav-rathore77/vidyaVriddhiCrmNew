# WhatsApp Inbox realtime (Socket.IO)

## How it runs

The CRM now uses a custom Next.js server (`server.ts`) so Socket.IO can share the same HTTP server:

```powershell
npm run dev     # Next.js + Socket.IO in development
npm run build   # Production build
npm start       # Next.js + Socket.IO in production
```

`npm run dev:next` and `npm run start:next` are kept as the plain Next.js fallbacks. Without the custom server, the inbox still works through its polling fallback, but Socket.IO events are unavailable.

Socket.IO requires a long-running Node.js host. It cannot run on a purely serverless Next.js deployment such as Vercel Functions. Deploy to a Node server/container (for example a VPS, Render, Railway, or Fly.io) if realtime is required.

## Authentication and tenant isolation

1. The browser gets the existing Supabase session and passes its access token in the Socket.IO handshake.
2. The server verifies the token with Supabase Auth.
3. The active organization comes from the existing httpOnly `crm-active-organization` cookie. It is only a selector.
4. The server verifies the user's `organization_members` membership before accepting the connection.
5. Every conversation-room join is checked against `whatsapp_conversations.organization_id`.
6. A client-supplied tenant ID is never trusted.

Rooms:

- `org:<organizationId>` — joined automatically after authentication.
- `conversation:<conversationId>` — joined only after the tenant ownership check.

## Events

| Event | Room | Purpose |
|---|---|---|
| `new_message` | conversation | A persisted inbound or outbound message |
| `message_status_updated` | conversation | Webhook status change (`sent`, `delivered`, `read`, `failed`) |
| `conversation_updated` | organization | Preview, assignment, status, or unread metadata changed |
| `unread_count_updated` | organization | Unread count changed |

Every emitter runs **after** the corresponding database write. Events are never broadcast globally.

## Client behavior

`lib/realtime/use-whatsapp-socket.ts`:

- Connects with the Supabase access token.
- Reconnects automatically.
- Re-joins the selected conversation after reconnect.
- Refreshes conversations and the open thread from the database when an event arrives.
- Refreshes after reconnect to recover missed messages.
- Falls back to the existing polling when Socket.IO is unavailable.

The database is always the source of truth, so the inbox does not render duplicate optimistic messages.

## Connection state recovery

Socket.IO connection-state recovery is enabled for short disconnects. For longer gaps, the client refetches the latest conversation page and message page from the REST API. Older messages remain available through cursor pagination.

## Multi-instance deployments

The default Socket.IO adapter is in-memory and is correct for a single Node instance. If you run multiple instances behind a load balancer, add the Socket.IO Redis adapter and a shared Redis instance. Without it, a socket connected to instance A will not receive an event emitted by instance B.

## Testing isolation

`tests/integration/whatsapp-socket.test.ts` starts a real Socket.IO server with fake tenant authentication and two clients:

- Tenant A joins its own conversation room.
- Tenant A is denied Tenant B's conversation room.
- Tenant A receives its own message event.
- Tenant B does not receive Tenant A's message or organization event.

Run:

```powershell
npm run test:whatsapp
```
