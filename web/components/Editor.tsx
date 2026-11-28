"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL, fmt, mediaUrl, runCommand, setLatency, uploadClip } from "../lib/api";
import { phraseToCommand } from "../lib/phrases";
import type { CutEvent, HoverTarget, LibraryItem, Sentence, Word } from "../lib/types";
import { useCut } from "../lib/useCut";
import Player, { type PlayerHandle } from "./Player";
import Timeline from "./Timeline";
import Transcript from "./Transcript";

const FLASH: Record<string, string> = {
  cut_here: "✂ CUT",
  zoom_here: "🔍 ZOOM",
  slowmo_here: "🐢 SLOW-MO",
  speed_clip: "⚡ SPEED",
  delete_here: "🗑 DELETED",
  caption_here: "💬 CAPTION",
  edit_caption: "💬 CAPTION",
  mark_here: "★ MARKED",
  nudge_last: "↔ NUDGED",
  remove_fillers: "✨ CLEANED",
  make_hook: "🪝 HOOK",
  set_caption_style: "💬 CAPTIONS",
  reframe: "📐 REFRAMED",
  undo: "↶ UNDO",
  redo: "↷ REDO",
  apply_style: "✨ YOUR USUAL",
  save_style: "★ STYLE SAVED",
  export: "🎬 EXPORTED",
  find: "📍 FOUND",
  focus: "🎯 FOCUS",
  open_video: "📂 OPENED",
  open_url: "☁️ DOWNLOADED",
  remove_range: "🗑 REMOVED",
  keep_sentences: "✂ TRIMMED",
  autopilot: "✨ AUTOPILOT",
};

const CHEATSHEET: Array<[string, string]> = [
  ["Action / Pause / From the top", "transport"],
  ["Cut", "split right here"],
  ["Zoom here", "punch-in"],
  ["Slow-mo this", "0.5× here"],
  ["Caption “bro what” here", "pop-up text"],
  ["Delete this part", "the sentence playing or the one you point at"],
  ["Earlier / Later", "fix the last edit"],
  ["Remove the dead air and every um", "whole video"],
  ["Find where I talk about …", "jump there"],
  ["Make this the hook", "point at a sentence"],
  ["TikTok captions, yellow on punchlines", "word-by-word"],
  ["Make it vertical", "9:16"],
  ["Save my style / Do my usual", "style memory"],
  ["Export for TikTok", "renders the MP4"],
  ["Show my videos / Open number two", "load any footage"],
  ["Select sentence three / Next sentence", "point by voice, then say “delete this”"],
  ["Edit it for me", "a whole short-form pass; one undo"],
];

export default function Editor() {
  const { state, events, connected, sendPlayhead, sendHover, onEvent } = useCut();
  const player = useRef<PlayerHandle>(null);
  const [time, setTime] = useState({ src: 0, out: 0, playing: false });
  const [flash, setFlash] = useState<{ text: string; key: number; ok: boolean } | null>(null);
  const [dev, setDev] = useState(false);
  const [devText, setDevText] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [library, setLibrary] = useState<LibraryItem[] | null>(null);

  useEffect(() => setDev(new URLSearchParams(window.location.search).has("dev")), []);

  const onTick = useCallback((t: { src: number; out: number; playing: boolean }) => setTime(t), []);

  useEffect(
    () =>
      onEvent((ev: CutEvent) => {
        if (ev.library) setLibrary(ev.library);
        if (ev.opened) setLibrary(null);
        if (ev.kind === "playback" || ev.kind === "list_videos" || ev.kind === "get_transcript") return;
        const text = ev.ok ? FLASH[ev.kind] : "✕ " + ev.message;
        if (text) setFlash({ text, key: Date.now(), ok: ev.ok });
      }),
    [onEvent],
  );
  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), flash.ok ? 900 : 2600);
    return () => clearTimeout(id);
  }, [flash]);

  if (!state) {
    return (
      <div className="center-screen">
        <Logo />
        <p className="dim">{connected ? "Loading…" : `Connecting to the Cut! backend at ${API_URL}…`}</p>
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

  return (
    <div className="app">
      <header className="topbar">
        <Logo small />
        <span className="filename" title={project.filename}>{project.filename}</span>
        <span className={`chip ${connected ? "ok" : "bad"}`}>{connected ? "● live" : "○ offline"}</span>
        {state.transcript && (
          <span className={`chip ${state.transcript.status === "done" ? "ok" : ""}`}>
            transcript: {state.transcript.status === "done" ? state.transcript.provider : state.transcript.status}
          </span>
        )}
        {ready && (
          <span className="chip">
            {fmt(editlist!.duration)} → <b>{fmt(plan!.out_duration)}</b>
          </span>
        )}
        {ready && <span className="chip">{editlist!.aspect === "source" ? "original frame" : editlist!.aspect}</span>}
        <span className="spacer" />
        <span className="dim small">Hold <kbd>fn</kbd> and talk</span>
        <button className="ghost" onClick={() => setShowSettings((s) => !s)} title="Settings">⚙</button>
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
                  <div key={flash.key} className={`flash ${flash.ok ? "" : "error"}`}>{flash.text}</div>
                )}
                {busy && <div className="processing-pill">Processing · {project.status}…</div>}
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
            <div className="center-screen">
              {project.status === "error" ? (
                <p className="error-text">Couldn't process this clip: {project.error}</p>
              ) : (
                <p className="dim">Reading your clip…</p>
              )}
            </div>
          )}
          {state.focus && (
            <FocusBar focus={state.focus} words={state.words ?? []} sentences={state.sentences ?? []} />
          )}
          {dev && (
            <form
              className="devbox"
              onSubmit={async (e) => {
                e.preventDefault();
                const phrase = devText;
                setDevText("");
                const cmd = phraseToCommand(phrase);
                if (!cmd) {
                  setFlash({ text: `✕ Not a command: ${phrase}`, key: Date.now(), ok: false });
                  return;
                }
                await runCommand(cmd.name, cmd.args);
              }}
            >
              <span className="dim small">dev · type what you'd say</span>
              <input value={devText} onChange={(e) => setDevText(e.target.value)} placeholder="cut · zoom here · export for tiktok" />
            </form>
          )}
        </section>

        <aside className="right">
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
            <div className="panel-title">Director's log</div>
            {events.length === 0 && <p className="dim small">Your spoken edits show up here.</p>}
            {events.slice(0, 14).map((ev, i) => (
              <div key={`${ev.at}-${i}`} className={`log-row ${ev.ok ? "" : "bad"}`}>
                <span className="when">{new Date(ev.at * 1000).toLocaleTimeString([], { minute: "2-digit", second: "2-digit" })}</span>
                <span className="what">{ev.message}</span>
                {ev.source === "hook" && <span className="src" title="Handled instantly by the VoiceOS transcript hook">⚡</span>}
                {ev.export && (
                  <a href={mediaUrl(ev.export.url)} target="_blank" rel="noreferrer">open</a>
                )}
              </div>
            ))}
          </div>
          {!!state.exports?.length && (
            <div className="exports">
              <div className="panel-title">Exports</div>
              {state.exports.slice(0, 4).map((x) => (
                <a key={x.name} className="export-row" href={mediaUrl(x.url)} target="_blank" rel="noreferrer">
                  🎬 {x.name} <span className="dim">{(x.bytes / 1e6).toFixed(1)} MB</span>
                </a>
              ))}
            </div>
          )}
          <details className="cheats" open={events.length < 3}>
            <summary className="panel-title">What to say</summary>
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

function Logo({ small }: { small?: boolean }) {
  return (
    <div className={`logo ${small ? "small" : ""}`}>
      <span className="clap" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      Cut!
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
      <Logo />
      <h1>Edit video by talking like a director.</h1>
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
        <input type="file" accept="video/*" hidden onChange={(e) => go(e.target.files?.[0])} />
        {pct === null ? (
          <>
            <b>Drop your raw clip</b>
            <span className="dim">or click to choose · MP4 / MOV · 30–60 s works best</span>
          </>
        ) : (
          <b>Uploading… {pct}%</b>
        )}
      </label>
      {err && <p className="error-text">{err}</p>}
      <p className="dim">Or hold <kbd>fn</kbd> and say “Show my videos.”</p>
      <p className="dim small">Then press play, hold <kbd>fn</kbd>, and say “Cut.” “Zoom here.” “Remove the dead air.”</p>
    </div>
  );
}

function Settings({ latency, onClose }: { latency: number; onClose: () => void }) {
  const [v, setV] = useState(latency);
  return (
    <div className="settings">
      <div className="panel-title">Timing</div>
      <p className="dim small">
        How far back “here” reaches when a command arrives through the agent. Instant commands (VoiceOS
        transcript hook) use the length of what you said instead.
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
