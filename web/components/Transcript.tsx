"use client";

import { useEffect, useMemo, useRef } from "react";
import type { HoverTarget, Plan, Sentence, Word } from "../lib/types";

const FILLERS = new Set(["um", "uh", "uhm", "umm", "erm", "er", "ah", "uhh", "hmm", "mm", "mhm"]);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, "");

interface Props {
  words: Word[];
  sentences: Sentence[];
  plan: Plan;
  punchlines: number[];
  focus?: HoverTarget;
  src: number;
  status?: string;
  provider?: string | null;
  error?: string | null;
  onSeekSrc: (s: number) => void;
  sendHover: (t: HoverTarget) => void;
}

/** Word-accurate transcript. Point at a word and say "delete this" or "make this the hook". */
export default function Transcript({ words, sentences, plan, punchlines, focus, src, status, provider, error, onSeekSrc, sendHover }: Props) {
  const box = useRef<HTMLDivElement>(null);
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
    return (
      <div className="transcript empty">
        {status === "running" || status === "pending" ? (
          <p>Transcribing your footage…</p>
        ) : (
          <>
            <p>No transcript{error ? `: ${error}` : "."}</p>
            <p className="dim">
              Cuts still snap to pauses and dead air still gets removed. Add a Backboard or OpenAI key, or install
              faster-whisper, for word-level editing.
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="transcript" ref={box} onMouseLeave={() => sendHover(null)}>
      <div className="transcript-head dim">Transcript · {provider ?? "?"} · point at words and speak</div>
      {sentences.map((s) => (
        <p key={s.index} className={focus?.kind === "sentence" && focus.index === s.index ? "focused" : ""}>
          <span className="num" title={`Say “select sentence ${s.index + 1}”`}>{s.index + 1}</span>
          {words.slice(s.i0, s.i1 + 1).map((w, k) => {
            const i = s.i0 + k;
            const cls = [
              "w",
              removed[i] ? "removed" : "",
              FILLERS.has(norm(w.text)) ? "filler" : "",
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
    </div>
  );
}
