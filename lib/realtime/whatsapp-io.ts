import type { Server } from "socket.io";

const GLOBAL_KEY = "__vidyavriddhiWhatsAppIO";

type GlobalWithWhatsAppIO = typeof globalThis & {
  [GLOBAL_KEY]?: Server;
};

/**
 * The custom server and Next.js route handlers share one Node.js process.
 * This global is the bridge that lets route handlers emit without importing
 * the HTTP server bootstrap.
 */
export function setWhatsAppIO(io: Server | null): void {
  (globalThis as GlobalWithWhatsAppIO)[GLOBAL_KEY] = io ?? undefined;
}

export function getWhatsAppIO(): Server | null {
  return (globalThis as GlobalWithWhatsAppIO)[GLOBAL_KEY] ?? null;
}
