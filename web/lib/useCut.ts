"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { WS_URL } from "./api";
import type { CutEvent, CutState, HoverTarget, Job, Progress } from "./types";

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
  const [job, setJob] = useState<Job | null>(null);
  const [progress, setProgress] = useState<{ project: string; progress: Progress | null } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const listeners = useRef(new Set<Listener>());

  useEffect(() => {
    let stopped = false;
    let standby = false; // another studio tab took over while this one was hidden
    let retry: ReturnType<typeof setTimeout> | undefined;
    const visible = () => document.visibilityState === "visible";
    const reportVisibility = () => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "visibility", visible: visible() }));
    };
    // When VoiceOS opens a fresh studio tab (because this one was out of sight), this hidden tab
    // steps aside: it disconnects and pauses, so voice commands and playback happen in one tab only.
    const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("cut-studio");
    const announce = () => tabs?.postMessage({ type: "here" });
    if (tabs) {
      tabs.onmessage = (msg) => {
        if (msg.data?.type !== "here" || visible() || standby) return;
        standby = true;
        clearTimeout(retry);
        wsRef.current?.close();
        document.querySelectorAll("video").forEach((v) => v.pause());
      };
    }
    const onVisibility = () => {
      if (visible()) {
        announce();
        if (standby) {
          standby = false;
          connect();
          return;
        }
      }
      reportVisibility();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const connect = () => {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;
      ws.onopen = () => {
        setConnected(true);
        reportVisibility();
      };
      ws.onclose = () => {
        setConnected(false);
        if (!stopped && !standby) retry = setTimeout(connect, 1000);
      };
      ws.onerror = () => ws.close();
      ws.onmessage = (msg) => {
        const data = JSON.parse(msg.data);
        if (data.type === "state") {
          setState(data as CutState);
          if (data.project) setProgress({ project: data.project.id, progress: data.progress ?? null });
        } else if (data.type === "progress") setProgress({ project: data.project, progress: data.progress });
        else if (data.type === "job") setJob(data.job as Job);
        else if (data.type === "event") {
          setEvents((prev) => [data as CutEvent, ...prev].slice(0, 40));
          listeners.current.forEach((fn) => fn(data as CutEvent));
        }
      };
    };
    connect();
    announce();
    return () => {
      stopped = true;
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", onVisibility);
      tabs?.close();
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

  const live = progress && state?.project && progress.project === state.project.id ? progress.progress : null;
  return { state, events, connected, job, setJob, progress: live, sendPlayhead, sendHover, onEvent };
}
