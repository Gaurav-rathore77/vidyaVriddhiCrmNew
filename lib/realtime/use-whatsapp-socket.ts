"use client";

import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/client";
import { WHATSAPP_SOCKET_EVENTS } from "@/lib/realtime/whatsapp-event-types";

/**
 * Connects the browser to the WhatsApp Socket.IO server using the existing
 * Supabase session. Failed connections degrade to the existing polling path.
 */
export function useWhatsAppSocket(input: {
  conversationId: string | null;
  onEvent: () => void;
}): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const onEventRef = useRef(input.onEvent);
  const conversationIdRef = useRef(input.conversationId);
  const hadConnectionRef = useRef(false);

  useEffect(() => {
    onEventRef.current = input.onEvent;
  }, [input.onEvent]);

  useEffect(() => {
    conversationIdRef.current = input.conversationId;
  }, [input.conversationId]);

  useEffect(() => {
    if (!getSupabaseConfig()) return;
    let active = true;
    let socket: Socket | null = null;
    let authSubscription: { unsubscribe: () => void } | null = null;
    const supabase = createClient();

    void supabase.auth.getSession().then(({ data }) => {
      if (!active || !data.session) return;
      socket = io({
        path: "/socket.io",
        auth: { token: data.session.access_token },
        withCredentials: true,
        autoConnect: false,
      });
      socketRef.current = socket;

      socket.on("connect", () => {
        setConnected(true);
        if (conversationIdRef.current) {
          socket?.emit("join_conversation", { conversationId: conversationIdRef.current });
        }
        if (hadConnectionRef.current) {
          // Reconnected: refetch conversations and the open thread from the DB.
          onEventRef.current();
        }
        hadConnectionRef.current = true;
      });
      socket.on("disconnect", () => setConnected(false));
      socket.on("connect_error", () => setConnected(false));

      for (const eventName of Object.values(WHATSAPP_SOCKET_EVENTS)) {
        socket.on(eventName, () => onEventRef.current());
      }

      const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === "TOKEN_REFRESHED" && session?.access_token) {
          socket?.emit("refresh_auth", { token: session.access_token });
        }
      });
      authSubscription = listener.subscription;

      socket.connect();
    });

    return () => {
      active = false;
      authSubscription?.unsubscribe();
      socket?.disconnect();
      socketRef.current = null;
    };
  }, []);

  useEffect(() => {
    const socket = socketRef.current;
    if (socket?.connected && input.conversationId) {
      socket.emit("join_conversation", { conversationId: input.conversationId });
    }
  }, [input.conversationId]);

  return { connected };
}
