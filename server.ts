import { createServer } from "node:http";
import next from "next";
import { Server as SocketIOServer } from "socket.io";
import { configureWhatsAppSocket } from "./lib/realtime/whatsapp-socket";
import { createWhatsAppSocketDependencies } from "./lib/realtime/whatsapp-socket-supabase";
import { setWhatsAppIO } from "./lib/realtime/whatsapp-io";

const dev = process.env.NODE_ENV !== "production" && !process.argv.includes("--prod");
const port = Number(process.env.PORT ?? 3000);
const app = next({ dev, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const httpServer = createServer((request, response) => {
    void handle(request, response);
  });

  const io = new SocketIOServer(httpServer, {
    path: "/socket.io",
    serveClient: false,
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
      skipMiddlewares: false,
    },
  });

  try {
    configureWhatsAppSocket(io, createWhatsAppSocketDependencies());
    setWhatsAppIO(io);
  } catch (error) {
    console.warn(
      "[socket.io] WhatsApp realtime is disabled:",
      error instanceof Error ? error.message : error,
    );
    io.use((_socket, next) => next(new Error("Realtime unavailable")));
  }

  httpServer.listen(port, () => {
    console.log(
      `> Vidyavriddhi CRM listening at http://localhost:${port} (${dev ? "development" : "production"})`,
    );
  });
}).catch((error: unknown) => {
  console.error("Failed to start the Next.js server.", error);
  process.exit(1);
});
