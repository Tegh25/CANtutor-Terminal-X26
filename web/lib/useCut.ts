"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { WS_URL } from "./api";
import type { CutEvent, CutState, HoverTarget } from "./types";

type Listener = (ev: CutEvent) => void;

/**
 * Live sync with the backend. In: state snapshots + command events.
 * Out: the playhead (~10 Hz) and what the mouse is pointing at, which is how
 * "here" and "this" resolve when a voice command arrives.
 */
export function useCut() {
  const [state, setState] = useState<CutState | null>(null);
  const [events, setEvents] = useState<CutEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const listeners = useRef(new Set<Listener>());

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;
      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!stopped) retry = setTimeout(connect, 1000);
      };
      ws.onerror = () => ws.close();
      ws.onmessage = (msg) => {
        const data = JSON.parse(msg.data);
        if (data.type === "state") setState(data as CutState);
        else if (data.type === "event") {
          setEvents((prev) => [data as CutEvent, ...prev].slice(0, 40));
          listeners.current.forEach((fn) => fn(data as CutEvent));
        }
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      wsRef.current?.close();
    };
  }, []);

  const send = useCallback((msg: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const sendPlayhead = useCallback(
    (src: number, out: number, playing: boolean) => send({ type: "playhead", src, out, playing }),
    [send],
  );
  const sendHover = useCallback((target: HoverTarget) => send({ type: "hover", target }), [send]);
  const onEvent = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  return { state, events, connected, sendPlayhead, sendHover, onEvent };
}
