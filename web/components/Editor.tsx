"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API_NAME, fmt, mediaUrl, retranscribe, runCommand, setLatency, uploadClip } from "../lib/api";
import type { CutEvent, CutState, HoverTarget, LibraryItem, Plan, Sentence, Word } from "../lib/types";
import { useCut } from "../lib/useCut";
import Logo from "./brand/Logo";
import History from "./History";
import Player, { type PlayerHandle } from "./Player";
import ProgressLine from "./ProgressLine";
import Timeline from "./Timeline";
import Transcript from "./Transcript";
import Voice from "./Voice";

/** The one-word confirmation that flashes over the picture after a single command. */
const FLASH: Record<string, string> = {
  cut_here: "Cut",
  zoom_here: "Zoom",
  slowmo_here: "Slow-mo",
  speed_clip: "Sped up",
  delete_here: "Deleted",
  caption_here: "Caption added",
  edit_caption: "Caption changed",
  mark_here: "Marked",
  nudge_last: "Nudged",
  remove_fillers: "Cleaned up",
  remove_part: "Removed",
  make_hook: "New opening line",
  set_caption_style: "Captions updated",
  reframe: "Reframed",
  undo: "Undone",
  redo: "Redone",
  restore: "Restored",
  apply_style: "Your usual, applied",
  save_style: "Style saved",
  export: "Exported",
  find: "Found it",
  focus: "Focused",
  open_video: "Opened",
  open_url: "Downloaded",
  remove_range: "Removed",
  keep_sentences: "Trimmed",
  autopilot: "Edited for you",
  make_short: "Short ready",
  punch_in: "Punch-ins added",
  write_post: "Caption copied",
};

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

/** The untouched recording as a plan, for the before/after comparison. */
function originalPlan(duration: number): Plan {
  return {
    pieces: [{ index: 0, src_start: 0, src_end: duration, rate: 1, zoom: 1, out_start: 0, out_end: duration, clip: 0 }],
    out_duration: duration,
    removed: [],
    splits: [],
    aspect: "source",
    captions: [],
  };
}

function speechNote(s: CutState["config"]["speech"] | undefined): string {
  if (!s) return "Connecting to the backend.";
  if (!s.installed) return "The local speech engine isn't installed. Stop Cut! and run scripts\\dev.ps1 again: it installs it.";
  if (!s.ready) return `The speech model (${s.model}, about ${s.download_mb} MB) hasn't been downloaded yet. Run scripts\\dev.ps1, or open a clip to fetch it.`;
  return "";
}

export default function Editor() {
  const { state, events, connected, job, progress, sendPlayhead, sendHover, onEvent } = useCut();
  const fileRef = useRef<HTMLInputElement>(null);
  const player = useRef<PlayerHandle>(null);
  const [time, setTime] = useState({ src: 0, out: 0, playing: false });
  const [flash, setFlash] = useState<{ text: string; key: number; ok: boolean } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [library, setLibrary] = useState<LibraryItem[] | null>(null);
  const [post, setPost] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);

  const onTick = useCallback((t: { src: number; out: number; playing: boolean }) => setTime(t), []);

  useEffect(
    () =>
      onEvent((ev: CutEvent) => {
        if (ev.library) setLibrary(ev.library);
        if (ev.opened) setLibrary(null);
        if (ev.post) setPost(ev.post);
        if (ev.kind === "playback" || ev.kind === "heard" || ev.kind === "export_started" || ev.kind === "say") return;
        if (!ev.ok) {
          setFlash({ text: ev.message, key: Date.now(), ok: false });
          return;
        }
        const label = FLASH[ev.kind];
        if (label) {
          setFlash({ text: label, key: Date.now(), ok: true });
          setCompare(false); // show the result of the change, not the original
        }
      }),
    [onEvent],
  );

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), flash.ok ? 1600 : 4200);
    return () => clearTimeout(id);
  }, [flash]);

  // Keyboard: Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) undo and redo, B compares with the original.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void runCommand(e.shiftKey ? "redo" : "undo");
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void runCommand("redo");
      } else if (!mod && !e.altKey && e.key.toLowerCase() === "b") {
        setCompare((c) => !c);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const duration = state?.editlist?.duration ?? 0;
  const original = useMemo(() => originalPlan(duration), [duration]);

  if (!state) {
    return (
      <div className="center-screen">
        <Logo size={34} />
        <p className="dim">
          {connected ? (
            <span className="loading-dots">Loading the studio</span>
          ) : (
            <>Connecting to the Cut! backend at {API_NAME}<span className="loading-dots" /></>
          )}
        </p>
        {!connected && (
          <p className="dim small">
            Start it with <code>scripts\dev.ps1</code> on Windows or <code>scripts/dev.sh</code> on a Mac.
          </p>
        )}
      </div>
    );
  }

  const speech = state.config.speech;
  const note = speechNote(speech);
  const examples = state.config.examples ?? [];
  const { project, plan, editlist } = state;
  const picker = library && <Library items={library} onClose={() => setLibrary(null)} />;
  if (!project) {
    return (
      <>
        <UploadScreen speechReady={!!speech?.ready} note={note} examples={examples} job={job} />
        {picker}
      </>
    );
  }

  const ready = !!(plan && editlist);
  const tr = state.transcript;
  const preparing =
    project.status !== "ready" && project.status !== "error"
      ? tr?.status === "running" && tr.stage
        ? tr.stage
        : "Reading the video"
      : null;
  const shown = compare ? original : plan!;
  const changed = ready && (editlist!.edits.length > 0 || editlist!.captionStyle?.auto || editlist!.aspect !== "source");

  return (
    <div className="app">
      <header className="topbar">
        <Link href="/" className="home" title="Cut! home">
          <Logo size={20} />
        </Link>
        <span className="filename" title={project.filename}>{project.filename}</span>
        {ready && (
          <span className="lengths" title={changed ? "Recording length → edited length" : "Recording length"}>
            {fmt(editlist!.duration)}
            {Math.abs(plan!.out_duration - editlist!.duration) > 0.05 && (
              <>
                {" "}<span className="dim">→</span> <b>{fmt(plan!.out_duration)}</b>
              </>
            )}
          </span>
        )}
        {ready && (
          <div className="viewswitch" role="group" aria-label="Compare with the original (B)">
            <button type="button" aria-pressed={!compare} onClick={() => setCompare(false)}>Edited</button>
            <button type="button" aria-pressed={compare} onClick={() => setCompare(true)} disabled={!changed} title="Press B to switch">
              Original
            </button>
          </div>
        )}
        <span className="spacer" />
        <span className={`live ${connected ? "on" : ""}`} role="img" aria-label={connected ? "Connected" : "Reconnecting"} title={connected ? "Connected to the backend" : "Reconnecting"} />
        <button className="icon-btn" onClick={() => setShowSettings((s) => !s)} title="VoiceOS timing" aria-label="VoiceOS timing settings" aria-expanded={showSettings}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 11V7.5M8 2.5h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
        <button type="button" className="btn btn-quiet btn-sm" title="Open another video" onClick={() => fileRef.current?.click()}>
          New clip
        </button>
        <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && uploadClip(e.target.files[0])} />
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
                  plan={shown}
                  focus={state.focus}
                  onTick={onTick}
                  sendPlayhead={sendPlayhead}
                  sendHover={sendHover}
                  onEvent={onEvent}
                />
                {compare && <div className="view-badge">Original recording</div>}
                {flash && (
                  <div key={flash.key} className={`flash ${flash.ok ? "" : "error"}`} role="status">
                    {flash.text}
                  </div>
                )}
                {preparing && <div className="processing-pill" role="status">{preparing}</div>}
              </div>
              <Timeline
                plan={plan!}
                editlist={editlist!}
                mode={compare ? "original" : "edited"}
                out={time.out}
                src={time.src}
                focus={state.focus}
                onSeekOut={(o) => player.current?.seekOut(o)}
                onSeekSrc={(s) => player.current?.seekSrc(s)}
                sendHover={sendHover}
              />
            </>
          ) : (
            <div className="center-screen stage-empty">
              {project.status === "error" ? (
                <p className="error-text">Couldn't read this video: {project.error}</p>
              ) : (
                <p className="dim loading-dots">{preparing ?? "Reading the video"}</p>
              )}
            </div>
          )}
          {state.focus && <FocusBar focus={state.focus} words={state.words ?? []} sentences={state.sentences ?? []} />}
          <Voice speechReady={!!speech?.ready} speechNote={note} examples={examples} job={job} progress={progress} />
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
              status={tr?.status}
              stage={tr?.stage}
              progress={progress?.stage === "transcribe" ? progress : null}
              error={tr?.error}
              took={tr?.took}
              provider={tr?.provider}
              speech={speech}
              onRetry={() => void retranscribe()}
              onSeekSrc={(s) => player.current?.seekSrc(s)}
              sendHover={sendHover}
            />
          )}
          {state.history && state.history.labels.length > 1 && (
            <History labels={state.history.labels} pointer={state.history.pointer} />
          )}
          {(!!state.exports?.length || progress?.stage === "export") && (
            <section className="exports" aria-label="Exports">
              <div className="panel-title">Exports</div>
              {/* A request in progress shows its export under its own checklist instead. */}
              {progress?.stage === "export" && job?.state !== "running" && <ProgressLine p={progress} />}
              {(state.exports ?? []).slice(0, 5).map((x) => (
                <a key={x.name} className="export-row" href={mediaUrl(x.url)} target="_blank" rel="noreferrer">
                  <span className="name">{x.name}</span>
                  <span className="dim">
                    {x.verified ? `${fmt(x.verified.duration)} · ` : ""}
                    {(x.bytes / 1e6).toFixed(1)} MB
                  </span>
                  {x.verified && (
                    <span className="checked" title={`Checked with ffprobe: ${x.verified.video.toUpperCase()} video${x.verified.audio ? ` + ${x.verified.audio.toUpperCase()} audio` : ""}, ${x.verified.width}×${x.verified.height}, length matches the edit`}>
                      Checked
                    </span>
                  )}
                </a>
              ))}
            </section>
          )}
          {post && (
            <section className="post">
              <div className="panel-title">
                Post caption <span className="dim small">copied to your clipboard</span>
              </div>
              <p>{post}</p>
              <button className="btn btn-quiet btn-sm" onClick={() => navigator.clipboard?.writeText(post)}>Copy again</button>
            </section>
          )}
          <section className="log" aria-label="Activity">
            <div className="panel-title">Activity</div>
            {events.length === 0 && <div className="log-empty dim">Everything you ask for, typed, spoken or through VoiceOS, is listed here.</div>}
            {events
              .filter((ev) => ev.kind !== "playback")
              .slice(0, 10)
              .map((ev, i) => (
                <div key={`${ev.at}-${i}`} className={`log-row ${ev.ok ? "" : "bad"}`}>
                  <span className="when">{new Date(ev.at * 1000).toLocaleTimeString([], { minute: "2-digit", second: "2-digit" })}</span>
                  <span className="what">
                    {ev.message}
                    {(ev.source === "hook" || ev.source === "tool") && <span className="src"> via VoiceOS</span>}
                  </span>
                  {typeof ev.took === "number" && ev.took >= 0.1 && <span className="took">{ev.took.toFixed(1)}s</span>}
                </div>
              ))}
          </section>
          <details className="cheats" open={events.length < 2}>
            <summary className="panel-title">What you can say</summary>
            {examples.map((x) => (
              <button key={x} type="button" className="cheat" onClick={() => window.dispatchEvent(new CustomEvent("cut-fill", { detail: x }))}>
                {x}
              </button>
            ))}
            <p className="dim small">Click one to put it in the command bar. Type it, hold the mic (or V) and say it, or say it to VoiceOS from any app.</p>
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
      ? `sentence ${focus.index + 1}: ${sentences[focus.index]?.text ?? ""}`
      : focus.kind === "word"
        ? `the word “${words[focus.index]?.text ?? ""}”`
        : focus.kind === "clip"
          ? `clip ${focus.index + 1}`
          : "a caption";
  return (
    <div className="focus-bar">
      <span className="what">Pointing at {what}</span>
      <span className="dim small">Say “delete this”, “make this the hook” or “clear focus”.</span>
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
      <div className="library" role="dialog" aria-label="Your videos" onClick={(e) => e.stopPropagation()}>
        <div className="library-head">
          <b>Your videos</b>
          <span className="dim small">Say “open number two”, or click one.</span>
          <span className="spacer" />
          <button className="btn btn-quiet btn-sm" onClick={onClose}>Close</button>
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

function UploadScreen({ speechReady, note, examples, job }: { speechReady: boolean; note: string; examples: string[]; job: ReturnType<typeof useCut>["job"] }) {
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
      <Link href="/" title="Cut! home">
        <Logo size={26} />
      </Link>
      <h1>Bring a raw take.</h1>
      <p className="dim sub">
        Drop a video, or just ask: “Clean up my latest recording, remove the pauses and filler words, add captions and
        export it.” Your latest recording is the newest clip in your Videos, Desktop or Camera Roll, or the last one you dropped here.
      </p>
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
            <b>Drop a video here</b>
            <span className="dim">or click to choose an MP4 or MOV. The original is never changed.</span>
          </>
        ) : (
          <>
            <b>{pct < 100 ? `Copying ${pct}%` : "Copied. Reading the video…"}</b>
            <div className="progress"><span style={{ width: `${pct}%` }} /></div>
          </>
        )}
      </label>
      <div className="upload-voice">
        <Voice speechReady={speechReady} speechNote={note} examples={examples} job={job} />
      </div>
      <div className="upload-actions">
        <button className="btn btn-quiet btn-sm" onClick={() => runCommand("list_videos", {})}>Show my videos</button>
      </div>
      {err && <p className="error-text">{err}</p>}
    </div>
  );
}

function Settings({ latency, onClose }: { latency: number; onClose: () => void }) {
  const [v, setV] = useState(latency);
  return (
    <div className="settings">
      <div className="panel-title">Timing for “here” through VoiceOS</div>
      <p className="dim small">
        How far back “cut here” reaches when the command goes through the VoiceOS agent, which adds a few seconds. The
        studio's own mic measures this itself.
      </p>
      <input type="range" min={0} max={3000} step={50} value={v} onChange={(e) => setV(Number(e.target.value))} aria-label="Latency in milliseconds" />
      <div className="row">
        <span>{v} ms</span>
        <button
          className="btn btn-primary btn-sm"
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
