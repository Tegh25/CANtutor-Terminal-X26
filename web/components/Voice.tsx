"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { say, sendVoice, type SayResult } from "../lib/api";
import type { Job, Progress } from "../lib/types";
import ProgressLine from "./ProgressLine";

type Phase = "idle" | "listening" | "transcribing" | "working" | "done" | "error";

interface Props {
  /** The local speech model is installed and downloaded. */
  speechReady: boolean;
  speechNote: string;
  examples: string[];
  job: Job | null;
  /** The backend's measured progress on a slow step (transcribing, exporting). */
  progress?: Progress | null;
  /** Called once a request finished, with what happened. */
  onResult?: (r: SayResult) => void;
}

const SPEECH_RMS = 0.02; // input level that counts as talking (for auto-stop in tap mode)
const TAP_MS = 280; // shorter press = tap to toggle; longer = hold to talk
const SILENCE_STOP_MS = 1400;
const MAX_MS = 20000;

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

/**
 * The one place you tell Cut! what to do: type, or hold the mic (or V) and speak.
 * Speech is recorded in the browser and transcribed by the local backend; nothing
 * goes to a cloud service. Every state shown here is a real state: the level ring
 * is the microphone's actual input, and the checklist is the backend's job.
 */
/** Which video was opened, and why a step failed, are worth reading without hovering. */
function stepText(s: { label: string; state: string; message: string }): string {
  if (s.state === "failed" && s.message) return `${s.label}: ${s.message}`;
  if (s.state === "done" && s.message && /^Open/.test(s.label)) return s.message;
  return s.label;
}

export default function Voice({ speechReady, speechNote, examples, job, progress, onResult }: Props) {
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [line, setLine] = useState<{ heard?: string; message?: string; error?: string } | null>(null);
  const [mode, setMode] = useState<"hold" | "tap">("hold");
  const [watched, setWatched] = useState<string | null>(null);
  useEffect(() => {
    if (job?.state === "running" && phase === "idle") setWatched(job.id);
  }, [job?.id, job?.state, phase]);
  const inputRef = useRef<HTMLInputElement>(null);
  const ringRef = useRef<HTMLSpanElement>(null);
  const rec = useRef<{
    stream: MediaStream;
    recorder: MediaRecorder;
    ctx: AudioContext;
    chunks: Blob[];
    pressedAt: number;
    /** Tap mode: keep listening until a pause, instead of until the button is released. */
    tap: boolean;
    spoke: boolean;
    quietSince: number;
    raf: number;
  } | null>(null);

  const finish = useCallback(
    (r: SayResult) => {
      if (r.ok) {
        setPhase("done");
        setLine({ heard: r.heard, message: r.message });
      } else {
        setPhase("error");
        setLine({ heard: r.heard, error: r.error || "That didn't work." });
      }
      onResult?.(r);
    },
    [onResult],
  );

  /** Put words in the command bar without running them: Enter runs them. */
  const fill = useCallback((words: string) => {
    setText(words);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(words.length, words.length);
      }
    });
  }, []);
  useEffect(() => {
    const onFill = (e: Event) => fill(String((e as CustomEvent).detail || ""));
    window.addEventListener("cut-fill", onFill);
    return () => window.removeEventListener("cut-fill", onFill);
  }, [fill]);

  const run = useCallback(
    async (words: string) => {
      setPhase("working");
      setLine({ heard: words });
      finish(await say(words));
    },
    [finish],
  );

  const stop = useCallback(
    (send: boolean) => {
      const r = rec.current;
      if (!r) return;
      rec.current = null;
      cancelAnimationFrame(r.raf);
      if (ringRef.current) ringRef.current.style.setProperty("--level", "0");
      r.recorder.onstop = async () => {
        r.stream.getTracks().forEach((t) => t.stop());
        void r.ctx.close();
        if (!send) {
          setPhase("idle");
          return;
        }
        const blob = new Blob(r.chunks, { type: r.recorder.mimeType || "audio/webm" });
        setPhase("transcribing");
        setLine(null);
        const res = await sendVoice(blob, Date.now());
        if (res.heard) setLine({ heard: res.heard });
        finish(res);
      };
      r.recorder.stop();
    },
    [finish],
  );

  const start = useCallback(
    async (how: "hold" | "tap") => {
      if (rec.current || phase === "transcribing" || phase === "working") return;
      if (!speechReady) {
        setPhase("error");
        setLine({ error: speechNote });
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        });
      } catch (e) {
        setPhase("error");
        const blocked = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
        setLine({
          error: blocked
            ? "The microphone is blocked. Allow it for this page in the browser's site settings, then try again."
            : "No microphone found. Plug one in, or type the command instead.",
        });
        return;
      }
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const recorder = new MediaRecorder(stream, MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? { mimeType: "audio/webm;codecs=opus" } : undefined);
      const state = { stream, recorder, ctx, chunks: [] as Blob[], pressedAt: performance.now(), tap: how === "tap",
        spoke: false, quietSince: 0, raf: 0 };
      recorder.ondataavailable = (e) => e.data.size && state.chunks.push(e.data);
      recorder.start(250);
      rec.current = state;
      setMode(how);
      setPhase("listening");
      setLine(null);
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        ringRef.current?.style.setProperty("--level", Math.min(1, rms * 9).toFixed(3));
        const now = performance.now();
        if (rms > SPEECH_RMS) {
          state.spoke = true;
          state.quietSince = 0;
        } else if (state.spoke && !state.quietSince) state.quietSince = now;
        const quietLong = state.quietSince && now - state.quietSince > SILENCE_STOP_MS;
        if (now - state.pressedAt > MAX_MS || (state.tap && quietLong)) {
          stop(true);
          return;
        }
        state.raf = requestAnimationFrame(tick);
      };
      state.raf = requestAnimationFrame(tick);
    },
    [phase, speechNote, speechReady, stop],
  );

  // Press: start listening. Release: a long press sends (hold to talk); a tap keeps listening until a pause.
  const press = () => {
    if (rec.current) {
      stop(true);
      return;
    }
    void start("hold");
  };
  const release = () => {
    const r = rec.current;
    if (!r) return;
    if (performance.now() - r.pressedAt < TAP_MS) {
      r.tap = true;
      setMode("tap");
      return;
    }
    if (!r.tap) stop(true);
  };

  // Hold V anywhere (except while typing) to talk.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.key.toLowerCase() !== "v" || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      void start("hold");
    };
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "v" || !rec.current) return;
      stop(performance.now() - rec.current.pressedAt > TAP_MS);
    };
    const focusBar = (e: KeyboardEvent) => {
      if (e.key === "/" && !isTyping(e.target)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === "Escape" && rec.current) stop(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("keydown", focusBar);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("keydown", focusBar);
    };
  }, [start, stop]);

  useEffect(() => () => stop(false), [stop]);

  // Once the backend starts running what was heard, say so (the mic request covers both steps).
  useEffect(() => {
    if (phase === "transcribing" && job?.state === "running") {
      setPhase("working");
      setLine({ heard: job.heard });
    }
  }, [job, phase]);

  // Steps are shown for this request, or for one VoiceOS started; never a stale earlier job.
  const ownJob = !!job && !!line?.heard && job.heard.trim() === line.heard.trim();
  // A request started elsewhere (VoiceOS, or this bar before the editor opened) stays on
  // screen once it finishes, so its outcome isn't lost.
  const watching = !!job && job.id === watched && phase === "idle";
  const showJob = !!job && job.steps.length > 1 && (ownJob || watching || (job.state === "running" && phase === "idle"));
  const single = ownJob && job!.steps.length === 1 ? job!.steps[0] : null;
  const busy = phase === "transcribing" || phase === "working";

  return (
    <div className={`voice ${phase}`}>
      <form
        className="cmdbar"
        onSubmit={(e) => {
          e.preventDefault();
          const words = text.trim();
          if (!words || busy) return;
          setText("");
          void run(words);
        }}
      >
        <button
          type="button"
          className="mic-btn"
          aria-label={phase === "listening" ? "Stop and send" : "Hold to talk (or hold V)"}
          aria-pressed={phase === "listening"}
          title={speechReady ? "Hold to talk, or tap and pause when you're done. Shortcut: hold V." : speechNote}
          disabled={busy}
          onPointerDown={(e) => {
            e.preventDefault();
            press();
          }}
          onPointerUp={release}
          onPointerLeave={() => rec.current && mode === "hold" && performance.now() - rec.current.pressedAt > TAP_MS && stop(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (rec.current) stop(true);
              else void start("tap");
            }
          }}
        >
          <span className="ring" ref={ringRef} aria-hidden="true" />
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
            <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={phase === "listening" ? "Listening…" : "Say or type what you want done"}
          aria-label="What should Cut! do?"
          disabled={phase === "listening"}
          list="cut-examples"
        />
        <datalist id="cut-examples">
          {examples.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        <button type="submit" className="send" disabled={!text.trim() || busy} aria-label="Run">
          <kbd>Enter</kbd>
        </button>
      </form>

      <div className="voice-status" role="status" aria-live="polite">
        {phase === "listening" && (
          <span className="state listening">
            Listening{mode === "hold" ? ". Let go to send" : ". Pause or tap again to send"}. Esc cancels.
          </span>
        )}
        {phase === "transcribing" && <span className="state working">Transcribing on this computer</span>}
        {line?.heard && phase !== "listening" && <span className="heard">“{line.heard}”</span>}
        {watching && !ownJob && !line?.heard && job?.heard && <span className="heard">“{job.heard}”</span>}
        {showJob && job ? (
          <ol className="jobsteps">
            {job.steps.map((s) => (
              <li key={s.label} className={s.state} title={s.message || undefined}>
                <StepIcon state={s.state} />
                <span>{stepText(s)}</span>
                {s.took != null && s.took >= 0.1 && s.state !== "running" && <span className="took">{s.took.toFixed(1)}s</span>}
              </li>
            ))}
          </ol>
        ) : (
          phase === "working" && <span className="state working">Working</span>
        )}
        {showJob && job?.state === "running" && progress?.stage === "export" && <ProgressLine p={progress} compact />}
        {phase === "done" && single && <span className="result">{single.message || single.label}</span>}
        {phase === "done" && !ownJob && line?.message && <span className="result">{line.message}</span>}
        {watching && !ownJob && job!.state !== "running" && job!.took != null && (
          <span className={`result ${job!.state === "failed" ? "bad" : ""}`}>
            {job!.state === "failed" ? "Stopped. Edits from this request were rolled back." : `Done in ${job!.took.toFixed(1)}s. Press play to watch it. One undo reverses all of it.`}
          </span>
        )}
        {phase === "done" && ownJob && !single && job!.took != null && (
          <span className="result">Done in {job!.took.toFixed(1)}s. One undo reverses all of it.</span>
        )}
        {phase === "error" && line?.error && <span className="result bad">{line.error}</span>}
        {phase === "idle" && !job && examples[0] && (
          <button type="button" className="try" onClick={() => fill(examples[0])} title="Puts it in the command bar. Enter runs it.">
            Example: “{examples[0]}”
          </button>
        )}
      </div>
    </div>
  );
}

function StepIcon({ state }: { state: string }) {
  if (state === "done")
    return (
      <svg viewBox="0 0 16 16" aria-label="done"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
    );
  if (state === "failed")
    return (
      <svg viewBox="0 0 16 16" aria-label="failed"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
    );
  if (state === "skipped")
    return (
      <svg viewBox="0 0 16 16" aria-label="nothing to do"><path d="M4 8h8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
    );
  if (state === "running") return <span className="spin" aria-label="running" />;
  return <span className="dot" aria-label="waiting" />;
}
