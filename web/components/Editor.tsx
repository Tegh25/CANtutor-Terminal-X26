"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL, fmt, loadSample, mediaUrl, runCommand, setLatency, uploadClip } from "../lib/api";
import { confetti, confettiFrom, fireworks } from "../lib/confetti";
import { phraseToCommand } from "../lib/phrases";
import type { CutEvent, HoverTarget, LibraryItem, Sentence, Word } from "../lib/types";
import { useCut } from "../lib/useCut";
import Logo from "./brand/Logo";
import Mascot, { type Mood } from "./brand/Mascot";
import Player, { type PlayerHandle } from "./Player";
import Timeline from "./Timeline";
import Transcript from "./Transcript";

const FLASH: Record<string, [string, Mood]> = {
  cut_here: ["CUT!", "snap"],
  zoom_here: ["ZOOM 🔍", "talk"],
  slowmo_here: ["SLOW-MO 🐢", "talk"],
  speed_clip: ["SPEED ⚡", "talk"],
  delete_here: ["GONE 🗑️", "snap"],
  caption_here: ["CAPTION 💬", "talk"],
  edit_caption: ["RESTYLED 🎨", "talk"],
  mark_here: ["MARKED ★", "talk"],
  nudge_last: ["NUDGED ↔", "think"],
  remove_fillers: ["SQUEAKY CLEAN ✨", "cheer"],
  make_hook: ["NEW HOOK 🪝", "cheer"],
  set_caption_style: ["CAPTIONS ON 💬", "cheer"],
  reframe: ["REFRAMED 📐", "talk"],
  undo: ["UNDO ↶", "think"],
  redo: ["REDO ↷", "think"],
  apply_style: ["YOUR USUAL 🪄", "cheer"],
  save_style: ["STYLE SAVED ★", "cheer"],
  export: ["THAT'S A WRAP 🎬", "cheer"],
  find: ["FOUND IT 📍", "talk"],
  focus: ["FOCUS 🎯", "talk"],
  open_video: ["OPENED 📂", "talk"],
  open_url: ["DOWNLOADED ☁️", "cheer"],
  remove_range: ["GONE 🗑️", "snap"],
  keep_sentences: ["TRIMMED ✂️", "cheer"],
  autopilot: ["AUTOPILOT ✨", "cheer"],
};

const CHEATSHEET: Array<[string, string]> = [
  ["Action · Pause · From the top", "playback"],
  ["Cut.", "split right here"],
  ["Zoom here.", "punch-in"],
  ["Slow-mo this.", "half speed here"],
  ["Caption “bro what” here.", "pop-up text"],
  ["Delete this part.", "the sentence playing, or what you point at"],
  ["Earlier. · Later.", "fix the last edit"],
  ["Remove the dead air and filler words.", "whole video"],
  ["Find where I talk about …", "jump there"],
  ["Make this the hook.", "point at a sentence"],
  ["TikTok captions, yellow on punchlines.", "word-by-word"],
  ["Make it vertical.", "9:16"],
  ["Save my style. · Do my usual.", "style memory"],
  ["Export for TikTok.", "renders the MP4"],
  ["Show my videos. · Open number two.", "load any footage"],
  ["Select sentence three. · Next sentence.", "point by voice, then say “delete this”"],
  ["Edit this for me.", "a whole short-form pass; one undo"],
];

const SUGGEST = ["Action", "Cut", "Zoom here", "Remove the dead air", "TikTok captions yellow on punchlines", "Make it vertical", "Export for TikTok"];

export default function Editor() {
  const { state, events, connected, sendPlayhead, sendHover, onEvent } = useCut();
  const player = useRef<PlayerHandle>(null);
  const cmdRef = useRef<HTMLInputElement>(null);
  const [time, setTime] = useState({ src: 0, out: 0, playing: false });
  const [flash, setFlash] = useState<{ text: string; mood: Mood; key: number; ok: boolean } | null>(null);
  const [cmd, setCmd] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [library, setLibrary] = useState<LibraryItem[] | null>(null);
  const [coachOpen, setCoachOpen] = useState(true);
  const [progress, setProgress] = useState({ played: false, edited: false, exported: false });
  const firstCut = useRef(true);

  useEffect(() => {
    setCoachOpen(localStorage.getItem("cut.coach") !== "done");
  }, []);

  const onTick = useCallback((t: { src: number; out: number; playing: boolean }) => {
    setTime(t);
    if (t.playing) setProgress((p) => (p.played ? p : { ...p, played: true }));
  }, []);

  useEffect(
    () =>
      onEvent((ev: CutEvent) => {
        if (ev.library) setLibrary(ev.library);
        if (ev.opened) setLibrary(null);
        if (ev.kind === "playback") return;
        if (!ev.ok) {
          setFlash({ text: ev.message, mood: "think", key: Date.now(), ok: false });
          return;
        }
        const f = FLASH[ev.kind];
        if (f) setFlash({ text: f[0], mood: f[1], key: Date.now(), ok: true });
        if (f && !["find", "undo", "redo", "focus", "open_video", "open_url"].includes(ev.kind)) {
          setProgress((p) => (p.edited ? p : { ...p, edited: true }));
        }
        if (ev.kind === "cut_here" && firstCut.current) {
          firstCut.current = false;
          confetti({ y: window.innerHeight * 0.55, count: 90 });
        }
        if (["remove_fillers", "make_hook", "apply_style", "autopilot"].includes(ev.kind)) confetti({ count: 60 });
        if (ev.kind === "export") {
          setProgress((p) => ({ ...p, exported: true }));
          fireworks(5);
          setTimeout(() => confetti({ count: 160 }), 300);
        }
      }),
    [onEvent],
  );

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), flash.ok ? 1150 : 2900);
    return () => clearTimeout(id);
  }, [flash]);

  // "/" focuses the command bar, like a search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        cmdRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sendPhrase = async (phrase: string) => {
    const c = phraseToCommand(phrase);
    if (!c) {
      setFlash({ text: `Didn't catch “${phrase}”. Try one from the list.`, mood: "think", key: Date.now(), ok: false });
      return;
    }
    await runCommand(c.name, c.args);
  };

  if (!state) {
    return (
      <div className="center-screen">
        <Mascot size={130} mood={connected ? "talk" : "sleep"} />
        <Logo size={40} dark />
        <p className="dim">
          {connected ? (
            <span className="loading-dots">Setting up the set</span>
          ) : (
            <>Waking up the crew at {API_URL}<span className="loading-dots" /></>
          )}
        </p>
        {!connected && <p className="dim small">Is the backend running? Start everything with <code>scripts/dev.sh</code>.</p>}
      </div>
    );
  }

  const { project, plan, editlist } = state;
  const picker = library && <Library items={library} onClose={() => setLibrary(null)} />;
  if (!project) {
    return (
      <>
        <UploadScreen />
        {picker}
      </>
    );
  }

  const ready = !!(plan && editlist);
  const busy = project.status !== "ready" && project.status !== "error";
  const steps = [
    { label: "Drop in a clip", done: true },
    { label: "Say “Action” to play", done: progress.played },
    { label: "Say “Cut.” while it plays", done: progress.edited },
    { label: "Say “Export for TikTok”", done: progress.exported },
  ];
  const allDone = steps.every((s) => s.done);

  return (
    <div className="app">
      <header className="topbar">
        <Link href="/" className="home" title="Back to the Cut! homepage">
          <Logo size={30} dark />
        </Link>
        <span className="filename" title={project.filename}>🎞️ {project.filename}</span>
        <span className={`chip ${connected ? "ok" : "bad"}`}>{connected ? "● on air" : "○ offline"}</span>
        {state.transcript && (
          <span className={`chip ${state.transcript.status === "done" ? "ok" : ""}`}>
            {state.transcript.status === "done" ? `📝 ${state.words?.length ?? 0} words` : `📝 ${state.transcript.status}`}
          </span>
        )}
        {ready && (
          <span className="chip">
            ⏱ {fmt(editlist!.duration)} → <b>{fmt(plan!.out_duration)}</b>
          </span>
        )}
        {ready && <span className="chip">{editlist!.aspect === "source" ? "original frame" : `📐 ${editlist!.aspect}`}</span>}
        <span className="spacer" />
        <span className="dim small">Hold your VoiceOS key and talk · or press <kbd>/</kbd> to type</span>
        <button className="ghost" onClick={() => setShowSettings((s) => !s)} title="Timing settings">⚙</button>
        <label className="ghost upload-btn" title="Load another clip">
          ⤒ New clip
          <input type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && uploadClip(e.target.files[0])} />
        </label>
      </header>

      {showSettings && <Settings latency={state.config.latency_ms} onClose={() => setShowSettings(false)} />}

      <main className="workspace">
        <section className="left">
          {ready ? (
            <>
              <div className="stage-wrap">
                <Player
                  ref={player}
                  project={project}
                  plan={plan!}
                  focus={state.focus}
                  onTick={onTick}
                  sendPlayhead={sendPlayhead}
                  sendHover={sendHover}
                  onEvent={onEvent}
                />
                {flash && (
                  <div key={flash.key} className={`flash ${flash.ok ? "" : "error"}`}>
                    {flash.ok && <Mascot size={42} mood={flash.mood} />}
                    {flash.text}
                  </div>
                )}
                {busy && <div className="processing-pill">Prepping your footage · {project.status}</div>}
              </div>
              <Timeline
                plan={plan!}
                editlist={editlist!}
                out={time.out}
                focus={state.focus}
                onSeekOut={(o) => player.current?.seekOut(o)}
                sendHover={sendHover}
              />
            </>
          ) : (
            <div className="center-screen" style={{ minHeight: "50vh" }}>
              {project.status === "error" ? (
                <>
                  <Mascot size={110} mood="think" />
                  <p className="error-text">Couldn’t read this clip: {project.error}</p>
                </>
              ) : (
                <>
                  <Mascot size={110} mood="talk" />
                  <p className="dim loading-dots">Reading your footage</p>
                </>
              )}
            </div>
          )}
          {state.focus && (
            <FocusBar focus={state.focus} words={state.words ?? []} sentences={state.sentences ?? []} />
          )}
          <form
            className="cmdbar"
            onSubmit={async (e) => {
              e.preventDefault();
              const phrase = cmd.trim();
              setCmd("");
              if (phrase) await sendPhrase(phrase);
            }}
          >
            <span className="mic">🎙️</span>
            <input
              ref={cmdRef}
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              placeholder="Type what you'd say… “cut”, “zoom here”, “export for tiktok”"
              aria-label="Type a command"
            />
            <button type="submit">Do it</button>
          </form>
          <div className="cmd-suggest">
            {SUGGEST.map((s) => (
              <button key={s} onClick={() => sendPhrase(s)}>{s}</button>
            ))}
          </div>
        </section>

        <aside className="right">
          {coachOpen && (
            <div className="coach">
              <button
                className="x"
                aria-label="Hide the guide"
                onClick={() => {
                  setCoachOpen(false);
                  localStorage.setItem("cut.coach", "done");
                }}
              >
                ✕
              </button>
              <div className="coach-head">
                <Mascot size={54} mood={allDone ? "cheer" : "talk"} />
                <b>{allDone ? "You’re a director now. 🎉" : "Your first take, in 4 lines"}</b>
              </div>
              <ol>
                {steps.map((s) => (
                  <li key={s.label} className={s.done ? "done" : ""}>
                    <span className="tick">{s.done ? "✓" : ""}</span>
                    {s.label}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {ready && (
            <Transcript
              words={state.words ?? []}
              sentences={state.sentences ?? []}
              plan={plan!}
              punchlines={editlist!.captionStyle?.punchlines ?? []}
              focus={state.focus}
              src={time.src}
              status={state.transcript?.status}
              provider={state.transcript?.provider}
              error={state.transcript?.error}
              onSeekSrc={(s) => player.current?.seekSrc(s)}
              sendHover={sendHover}
            />
          )}
          <div className="log">
            <div className="panel-title">🎬 Director’s log</div>
            {events.length === 0 && (
              <div className="log-empty">
                <Mascot size={44} mood="sleep" />
                Quiet on set. Your spoken edits land here.
              </div>
            )}
            {events.slice(0, 14).map((ev, i) => (
              <div key={`${ev.at}-${i}`} className={`log-row ${ev.ok ? "" : "bad"}`}>
                <span className="when">{new Date(ev.at * 1000).toLocaleTimeString([], { minute: "2-digit", second: "2-digit" })}</span>
                <span className="what">{ev.message}</span>
                {ev.source === "hook" && <span className="src" title="Handled instantly by VoiceOS">⚡</span>}
                {ev.export && (
                  <a href={mediaUrl(ev.export.url)} target="_blank" rel="noreferrer">play ▶</a>
                )}
              </div>
            ))}
          </div>
          {!!state.exports?.length && (
            <div className="exports">
              <div className="panel-title">🍿 Ready to post</div>
              {state.exports.slice(0, 4).map((x) => (
                <a
                  key={x.name}
                  className="export-row"
                  href={mediaUrl(x.url)}
                  target="_blank"
                  rel="noreferrer"
                  onMouseEnter={(e) => confettiFrom(e.currentTarget, 12)}
                >
                  🎬 {x.name} <span className="dim">{(x.bytes / 1e6).toFixed(1)} MB</span>
                </a>
              ))}
            </div>
          )}
          <details className="cheats" open={events.length < 3}>
            <summary className="panel-title">📣 What to say</summary>
            {CHEATSHEET.map(([say, what]) => (
              <div key={say} className="cheat">
                <b>“{say}”</b>
                <span className="dim">{what}</span>
              </div>
            ))}
          </details>
        </aside>
      </main>
      {picker}
    </div>
  );
}

function FocusBar({ focus, words, sentences }: { focus: NonNullable<HoverTarget>; words: Word[]; sentences: Sentence[] }) {
  const what =
    focus.kind === "sentence"
      ? `sentence ${focus.index + 1} · ${sentences[focus.index]?.text ?? ""}`
      : focus.kind === "word"
        ? `the word “${words[focus.index]?.text ?? ""}”`
        : focus.kind === "clip"
          ? `clip ${focus.index + 1}`
          : "a caption";
  return (
    <div className="focus-bar">
      <span>🎯</span>
      <span className="what">Focused on {what}</span>
      <span className="dim small">say “delete this” · “make this the hook” · “clear focus”</span>
    </div>
  );
}

function Library({ items, onClose }: { items: LibraryItem[]; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="library-backdrop" onClick={onClose}>
      <div className="library" onClick={(e) => e.stopPropagation()}>
        <div className="library-head">
          <b>Your videos</b>
          <span className="dim small">say “open number two”</span>
          <span className="spacer" />
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
        {items.map((v) => (
          <button key={v.number} className="library-row" onClick={() => runCommand("open_video", { number: v.number })}>
            <span className="num">{v.number}</span>
            <span className="name">{v.name}</span>
            <span className="dim small">{v.where} · {v.size_mb} MB · {v.modified}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function UploadScreen() {
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const go = async (file?: File) => {
    if (!file) return;
    setErr(null);
    setPct(0);
    try {
      await uploadClip(file, setPct);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setPct(null);
    }
  };
  return (
    <div className="center-screen upload">
      <Link href="/" title="Back to the homepage">
        <Logo size={44} dark />
      </Link>
      <h1>
        Roll the <span className="scribble">raw take.</span>
      </h1>
      <p className="sub">Long, rambly, full of filler words? Perfect. That’s what we’re here for.</p>
      <label
        className={`dropzone ${drag ? "drag" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void go(e.dataTransfer.files?.[0]);
        }}
      >
        <span className="filmstrip top" />
        <input type="file" accept="video/*" hidden onChange={(e) => go(e.target.files?.[0])} />
        <Mascot size={110} mood={drag ? "cheer" : pct !== null ? "talk" : "idle"} />
        {pct === null ? (
          <>
            <b>Drop your clip here</b>
            <span className="dim">or click to choose · MP4 or MOV · 30–60 seconds is the sweet spot</span>
          </>
        ) : (
          <>
            <b>{pct < 100 ? `Uploading… ${pct}%` : "Got it! Prepping the set…"}</b>
            <div className="progress"><span style={{ width: `${pct}%` }} /></div>
          </>
        )}
        <span className="filmstrip bot" />
      </label>
      <div className="upload-actions">
        <button
          className="btn btn-sun"
          onClick={async (e) => {
            setErr(null);
            confettiFrom(e.currentTarget, 40);
            try {
              await loadSample();
            } catch (x) {
              setErr(x instanceof Error ? x.message : String(x));
            }
          }}
        >
          🎬 Try a sample clip
        </button>
        <Link href="/" className="btn btn-ghost">How does this work?</Link>
      </div>
      {err && <p className="error-text">{err}</p>}
      <p className="dim small">Or hold your VoiceOS key and say “Show my videos.”</p>
      <div className="how-mini">
        <span><b>1</b>Drop a clip</span>
        <span><b>2</b>Say “Action”</span>
        <span><b>3</b>Say “Cut.”</span>
      </div>
    </div>
  );
}

function Settings({ latency, onClose }: { latency: number; onClose: () => void }) {
  const [v, setV] = useState(latency);
  return (
    <div className="settings">
      <div className="panel-title">⏱ Timing</div>
      <p className="dim small">
        How far back “here” reaches when a command comes through the VoiceOS agent. Instant commands use the length of
        what you said instead.
      </p>
      <input type="range" min={0} max={3000} step={50} value={v} onChange={(e) => setV(Number(e.target.value))} />
      <div className="row">
        <span>{v} ms</span>
        <button
          onClick={async () => {
            await setLatency(v);
            onClose();
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}
