"use client";

import { useEffect, useMemo, useRef } from "react";
import type { HoverTarget, Plan, Progress, Sentence, Word } from "../lib/types";
import ProgressLine from "./ProgressLine";

// Same rule as backend/cut/timeline.py is_filler: drawn-out "ummm" / "uhhh" count; "like" never does.
const FILLER = /^(?:u+m+|u+h+|u+h+m+|h+m+|e+r+m*|a+h+|m+|m+h+m+|mhm)$/;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, "");

interface Props {
  words: Word[];
  sentences: Sentence[];
  plan: Plan;
  punchlines: number[];
  focus?: HoverTarget;
  src: number;
  status?: string;
  stage?: string | null;
  progress?: Progress | null;
  provider?: string | null;
  error?: string | null;
  took?: number | null;
  speech?: { installed: boolean; ready: boolean; model: string; download_mb: number | null };
  onRetry: () => void;
  onSeekSrc: (s: number) => void;
  sendHover: (t: HoverTarget) => void;
}

/** Word-accurate transcript. Point at a word and say "delete this" or "make this the hook". */
export default function Transcript({ words, sentences, plan, punchlines, focus, src, status, stage, progress, provider, error, took, speech, onRetry, onSeekSrc, sendHover }: Props) {
  const box = useRef<HTMLElement>(null);
  const removed = useMemo(() => {
    const r = plan.removed;
    return words.map((w) => r.some(([a, b]) => w.start >= a - 0.02 && w.end <= b + 0.02));
  }, [words, plan.removed]);
  const punch = useMemo(() => new Set(punchlines), [punchlines]);
  const current = words.findIndex((w) => src >= w.start && src < w.end + 0.05);

  useEffect(() => {
    if (current < 0 || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(`[data-w="${current}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [current]);

  useEffect(() => {
    const spot = focus && box.current?.querySelector<HTMLElement>(".focused");
    spot?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus?.kind, focus && "index" in focus ? focus.index : null]);

  if (!words.length) {
    if (status === "running" || status === "pending") {
      return (
        <section className="transcript empty" aria-label="Transcript">
          <div className="panel-title">Transcript</div>
          {progress ? (
            <ProgressLine p={progress} />
          ) : (
            <>
              <p className="working">{stage || "Transcribing on this computer"}</p>
              <div className="indeterminate" aria-hidden="true"><span /></div>
            </>
          )}
          <p className="dim small">The first clip after starting Cut! also loads the speech model, which takes a few seconds.</p>
        </section>
      );
    }
    const canRun = speech?.installed;
    return (
      <section className="transcript empty" aria-label="Transcript">
        <div className="panel-title">Transcript</div>
        {status === "unavailable" && !error && provider && provider !== "none" ? (
          <p>No speech found in this video.</p>
        ) : (
          <p>This video hasn't been transcribed{error ? ":" : "."}</p>
        )}
        {error && <p className="error-text small">{error}</p>}
        {canRun ? (
          <>
            {!speech?.ready && (
              <p className="dim small">The speech model downloads once (about {speech?.download_mb} MB), then works offline.</p>
            )}
            <button className="btn btn-primary btn-sm" onClick={onRetry}>
              {speech?.ready ? "Transcribe now" : "Download the model and transcribe"}
            </button>
          </>
        ) : (
          <p className="dim small">
            The local speech engine isn't installed. Stop Cut! and run <code>scripts\dev.ps1</code> again: it installs it.
          </p>
        )}
        <p className="dim small">Without a transcript you can still remove long pauses. Filler words, captions and “the part about …” need one.</p>
      </section>
    );
  }

  return (
    <section className="transcript" ref={box} onMouseLeave={() => sendHover(null)} aria-label="Transcript">
      <div className="panel-title">
        Transcript
        <span className="dim small">
          {provider === "local" ? "on this computer" : provider ? `via ${provider}` : ""}
          {took ? ` in ${took.toFixed(1)}s` : ""}
        </span>
      </div>
      <p className="transcript-head dim small">Click a word to jump to it. Removed words are struck through; filler words are amber.</p>
      {sentences.map((s) => (
        <p key={s.index} className={focus?.kind === "sentence" && focus.index === s.index ? "focused" : ""}>
          <span className="num" title={`Say “select sentence ${s.index + 1}”`}>{s.index + 1}</span>
          {words.slice(s.i0, s.i1 + 1).map((w, k) => {
            const i = s.i0 + k;
            const cls = [
              "w",
              removed[i] ? "removed" : "",
              FILLER.test(norm(w.text)) ? "filler" : "",
              i === current ? "current" : "",
              punch.has(i) ? "punch" : "",
              focus?.kind === "word" && focus.index === i ? "focused" : "",
            ].join(" ");
            return (
              <span
                key={i}
                data-w={i}
                className={cls}
                onMouseEnter={() => sendHover({ kind: "word", index: i })}
                onClick={() => onSeekSrc(w.start)}
              >
                {w.text}{" "}
              </span>
            );
          })}
        </p>
      ))}
    </section>
  );
}
