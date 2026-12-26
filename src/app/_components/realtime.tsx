"use client";

import { useSession } from "@/client/auth";
import type { RealtimeEvent } from "@/server/realtime";
import { api } from "@/trpc/react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import SuperJSON from "superjson";

const MAX_RETRY_MS = 15_000;

type Listener = (event: RealtimeEvent) => void;

const RealtimeContext = createContext<{
  subscribe: (listener: Listener) => () => void;
  subscribeOpen: (listener: () => void) => () => void;
} | null>(null);

/**
 * Opens ONE EventSource to `/api/stream` for the whole app and fans events out
 * to any component that subscribes. Using a single connection keeps presence
 * accurate (one connection per tab) and avoids duplicate streams.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { data: session } = useSession();
  const userId = session?.user.id;
  const utils = api.useUtils();
  const listenersRef = useRef<Set<Listener>>(new Set());
  const openListenersRef = useRef<Set<() => void>>(new Set());

  useEffect(() => {
    if (!userId) return;

    let source: EventSource;
    let retryTimer: ReturnType<typeof setTimeout>;
    let failures = 0;

    const connect = () => {
      source = new EventSource("/api/stream");
      source.onopen = () => {
        console.info("[realtime] connected", { failures });
        failures = 0;
        // Events from before this moment were missed.
        void utils.invalidate();
        for (const listener of openListenersRef.current) listener();
      };
      source.onmessage = (e) => {
        let event: RealtimeEvent;
        try {
          event = SuperJSON.parse<RealtimeEvent>(e.data as string);
        } catch (error) {
          console.warn("[realtime] unreadable event", error);
          return;
        }
        for (const listener of listenersRef.current) listener(event);
      };
      source.onerror = () => {
        // The browser retries a dropped connection itself, but gives up on an
        // error response, such as the ingress' 503 during a deploy.
        if (source.readyState !== EventSource.CLOSED) return;
        const delay = Math.min(1_000 * 2 ** failures++, MAX_RETRY_MS);
        console.warn("[realtime] connection refused", { failures, delay });
        retryTimer = setTimeout(connect, delay);
      };
    };
    connect();

    return () => {
      clearTimeout(retryTimer);
      source.close();
    };
  }, [userId, utils]);

  const subscribe = (listener: Listener) => {
    listenersRef.current.add(listener);
    return () => listenersRef.current.delete(listener);
  };

  const subscribeOpen = (listener: () => void) => {
    openListenersRef.current.add(listener);
    return () => openListenersRef.current.delete(listener);
  };

  return (
    <RealtimeContext.Provider value={{ subscribe, subscribeOpen }}>
      {children}
    </RealtimeContext.Provider>
  );
}

/** Register a handler for realtime events. Re-subscribes if `handler` changes. */
export function useRealtimeEvent(handler: Listener) {
  const ctx = useContext(RealtimeContext);
  const handlerRef = useRef(handler);

  // Keep the ref pointing at the latest handler without re-subscribing.
  // Assigning in an effect (not during render) satisfies react-hooks/refs.
  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!ctx) return;
    return ctx.subscribe((event) => handlerRef.current(event));
  }, [ctx]);
}

/**
 * Runs every time the connection opens, also after a reconnect, to catch up on
 * missed events. Queries need nothing: the provider refetches all of them.
 */
export function useRealtimeOpen(handler: () => void) {
  const ctx = useContext(RealtimeContext);
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!ctx) return;
    return ctx.subscribeOpen(() => handlerRef.current());
  }, [ctx]);
}
