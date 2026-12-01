"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { mediaUrl } from "../lib/api";
import type { CaptionEvent, CutEvent, HoverTarget, Piece, Plan, ProjectInfo } from "../lib/types";

export interface PlayerHandle {
  seekOut: (o: number) => void;
  seekSrc: (s: number) => void;
  toggle: () => void;
}

interface Props {
  project: ProjectInfo;
  plan: Plan;
  focus?: HoverTarget;
  onTick: (t: { src: number; out: number; playing: boolean }) => void;
  sendPlayhead: (src: number, out: number, playing: boolean) => void;
  sendHover: (t: HoverTarget) => void;
  onEvent: (fn: (ev: CutEvent) => void) => () => void;
}

function aspectOf(plan: Plan, project: ProjectInfo): number {
  const map: Record<string, number> = { "9:16": 9 / 16, "1:1": 1, "16:9": 16 / 9 };
  return map[plan.aspect] ?? (project.width && project.height ? project.width / project.height : 16 / 9);
}

const pieceAtSrc = (pieces: Piece[], s: number) =>
  pieces.findIndex((p) => s >= p.src_start - 0.01 && s < p.src_end - 0.005);
const pieceAtOut = (pieces: Piece[], o: number) =>
  Math.max(0, pieces.findIndex((p) => o >= p.out_start - 0.001 && o < p.out_end));

/**
 * The live preview is a pure function of the plan: it plays the source video
 * piece by piece in output order, seeking across cuts and the moved hook,
 * retiming slow-mo with playbackRate, and applying zoom with a CSS transform.
 * Nothing is rendered by ffmpeg until export, so edits appear instantly.
 */
const Player = forwardRef<PlayerHandle, Props>(function Player(
  { project, plan, focus, onTick, sendPlayhead, sendHover, onEvent },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const planRef = useRef(plan);
  const pieceRef = useRef(0);
  const outRef = useRef(0);
  const [out, setOut] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  planRef.current = plan;

  // Fit the frame inside the stage at the edit's aspect ratio (letterboxed, never overflowing).
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBox({ w: width, h: height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const goToPiece = useCallback((idx: number, offsetSrc?: number) => {
    const v = videoRef.current;
    const p = planRef.current.pieces[idx];
    if (!v || !p) return;
    pieceRef.current = idx;
    v.currentTime = offsetSrc ?? p.src_start;
    v.playbackRate = p.rate;
  }, []);

  const seekOut = useCallback(
    (o: number) => {
      const pieces = planRef.current.pieces;
      if (!pieces.length) return;
      const clamped = Math.max(0, Math.min(o, planRef.current.out_duration - 0.01));
      const idx = pieceAtOut(pieces, clamped);
      const p = pieces[idx];
      goToPiece(idx, p.src_start + (clamped - p.out_start) * p.rate);
    },
    [goToPiece],
  );

  const seekSrc = useCallback(
    (s: number) => {
      const pieces = planRef.current.pieces;
      const idx = pieceAtSrc(pieces, s);
      if (idx >= 0) goToPiece(idx, s);
      else {
        const next = pieces.findIndex((p) => p.src_start >= s);
        goToPiece(next >= 0 ? next : 0);
      }
    },
    [goToPiece],
  );

  const toggle = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (outRef.current >= planRef.current.out_duration - 0.05) goToPiece(0);
      void v.play();
    } else v.pause();
  }, [goToPiece]);

  useImperativeHandle(ref, () => ({ seekOut, seekSrc, toggle }), [seekOut, seekSrc, toggle]);

  // The playback engine.
  useEffect(() => {
    let raf = 0;
    let lastUi = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const v = videoRef.current;
      const pl = planRef.current;
      if (!v || !pl.pieces.length) return;
      let p = pl.pieces[pieceRef.current];
      const t = v.currentTime;
      if (!p || t < p.src_start - 0.08 || t > p.src_end + 0.3) {
        // The plan changed under us or the user seeked: re-locate.
        let idx = pieceAtSrc(pl.pieces, t);
        if (idx < 0) {
          idx = pl.pieces.findIndex((q) => q.src_start >= t);
          if (idx < 0) idx = 0;
          goToPiece(idx);
        }
        pieceRef.current = idx;
        p = pl.pieces[idx];
      }
      if (!v.paused && v.currentTime >= p.src_end - 0.012) {
        const next = pl.pieces[pieceRef.current + 1];
        if (!next) {
          v.pause();
          outRef.current = pl.out_duration;
        } else {
          pieceRef.current += 1;
          if (Math.abs(next.src_start - v.currentTime) > 0.04) v.currentTime = next.src_start;
          p = next;
        }
      }
      if (Math.abs(v.playbackRate - p.rate) > 1e-3) v.playbackRate = p.rate;
      const within = Math.min(Math.max(v.currentTime, p.src_start), p.src_end);
      outRef.current = Math.min(pl.out_duration, p.out_start + (within - p.src_start) / p.rate);
      if (now - lastUi > 50) {
        lastUi = now;
        setOut(outRef.current);
        setZoom(p.zoom);
        onTick({ src: v.currentTime, out: outRef.current, playing: !v.paused });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [goToPiece, onTick]);

  // Stream the playhead so "here" resolves to the right moment on the backend.
  useEffect(() => {
    const id = setInterval(() => {
      const v = videoRef.current;
      if (v) sendPlayhead(v.currentTime, outRef.current, !v.paused);
    }, 100);
    return () => clearInterval(id);
  }, [sendPlayhead]);

  // Voice-driven transport and jumps.
  useEffect(
    () =>
      onEvent((ev) => {
        const v = videoRef.current;
        if (!v) return;
        if (typeof ev.seek === "number") seekSrc(ev.seek);
        if (typeof ev.seek_out === "number") seekOut(ev.seek_out);
        const c = ev.control;
        if (c) {
          if (c.action === "play") {
            if (outRef.current >= planRef.current.out_duration - 0.05) goToPiece(0);
            void v.play();
          } else if (c.action === "pause") v.pause();
          else if (c.action === "restart") {
            goToPiece(0);
            void v.play();
          } else if (c.action === "back") seekOut(outRef.current - c.seconds);
          else if (c.action === "forward") seekOut(outRef.current + c.seconds);
        }
      }),
    [onEvent, seekSrc, seekOut, goToPiece],
  );

  // The preview skips cuts frame by frame, which browsers stop doing in a hidden tab; pause instead
  // of letting it play through the parts that were removed.
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) videoRef.current?.pause();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  // Space toggles playback (handy while testing; the product is voice-first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const active: CaptionEvent[] = plan.captions.filter((c) => out >= c.out_start && out < c.out_end);
  const aspect = aspectOf(plan, project);
  const vertical = aspect < 1;
  const frameW = Math.max(0, Math.min(box.w, box.h * aspect));
  const frameH = aspect ? frameW / aspect : 0;

  return (
    <div className="stage" ref={stageRef}>
      <div className="frame" style={{ width: frameW, height: frameH }} onClick={toggle}>
        <video
          ref={videoRef}
          src={mediaUrl(project.media_url)}
          playsInline
          preload="auto"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onLoadedMetadata={() => {
            const pieces = planRef.current.pieces;
            if (pieces.length && videoRef.current && videoRef.current.currentTime === 0) goToPiece(0);
          }}
          style={{ transform: `scale(${zoom})` }}
        />
        <div className="captions">
          {active.map((c) => (
            <div
              key={c.id}
              className={`caption ${c.kind} ${focus?.kind === "caption" && focus.id === c.id ? "focused" : ""}`}
              style={{ fontSize: captionPx(c, frameW, frameH, vertical) }}
              onMouseEnter={() => sendHover({ kind: "caption", id: c.id })}
              onMouseLeave={() => sendHover(null)}
              onClick={(e) => e.stopPropagation()}
            >
              {c.parts.map((p, i) => (
                <span key={i} style={{ color: p.hl ? c.highlight : c.color }}>
                  {p.text.toUpperCase()}
                  {i < c.parts.length - 1 ? " " : ""}
                </span>
              ))}
            </div>
          ))}
        </div>
        {!playing && (
          <div className="play-hint">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
            <small>Space to play</small>
          </div>
        )}
        {zoom >= 1.15 && <div className="badge zoom-badge">Zoom {zoom.toFixed(2)}×</div>}
      </div>
    </div>
  );
});

export default Player;

const CAPTION_FONT = '"Arial Black", "Archivo Variable", Impact, sans-serif';
let measureCtx: CanvasRenderingContext2D | null = null;

/** The caption's font size, worked out exactly as the exporter does (render.py _draw_event):
 *  start at 5% of the frame height (7.5% for landscape) and shrink by 10% steps until the
 *  line fits in 90% of the width. So the preview shows the size and line the file will have. */
function captionPx(c: CaptionEvent, w: number, h: number, vertical: boolean): number {
  if (!w || !h) return 0;
  let size = Math.floor(h * (vertical ? 0.05 : 0.075) * c.size);
  if (typeof document === "undefined") return size;
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return size;
  const text = c.parts.map((p) => p.text.toUpperCase()).join(" ");
  while (size > 6) {
    measureCtx.font = `900 ${size}px ${CAPTION_FONT}`;
    if (measureCtx.measureText(text).width <= w * 0.9) break;
    size = Math.floor(size * 0.9);
  }
  return size;
}
