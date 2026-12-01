"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { EXAMPLES } from "../../lib/examples";
import Logo from "../brand/Logo";

/* ------------------------------------------------------------------ the illustration
   One orchestrated moment: a spoken request (cyan) becomes an edit (amber). It shows what
   the clean-up does to a take, with the step names the studio really reports. It is an
   illustration, labelled as one: no invented timings or savings. */

const SAID = "Clean up my latest recording, remove the pauses and filler words, add captions and export it.";
// A raw intro take: words, filler words (f) and pauses (p, relative length).
const TAKE: Array<[string, "w" | "f" | "p"]> = [
  ["Today,", "w"], ["we're,", "w"], ["uhhh", "f"], ["", "p"], ["introducing", "w"], ["Cut!", "w"],
  ["A", "w"], ["free,", "w"], ["ummm", "f"], ["", "p"], ["voice-first", "w"], ["video", "w"], ["editor", "w"],
  ["that,", "w"], ["uhh", "f"], ["", "p"], ["turns", "w"], ["raw", "w"], ["recordings", "w"], ["into", "w"],
  ["polished", "w"], ["content.", "w"],
];
const STEPS = ["Open latest recording", "Remove pauses and filler words", "Add captions", "Export"];

function useSequence(steps: number, stepMs: number, holdMs: number) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStep(steps);
      return;
    }
    let s = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      s = s >= steps ? 0 : s + 1;
      setStep(s);
      timer = setTimeout(tick, s >= steps ? holdMs : stepMs);
    };
    timer = setTimeout(tick, 700);
    return () => clearTimeout(timer);
  }, [steps, stepMs, holdMs]);
  return step;
}

function Illustration() {
  // 0 idle · 1 heard · 2..5 steps complete one by one
  const step = useSequence(5, 1100, 5000);
  const cleaned = step >= 3;
  const captioned = step >= 4;
  return (
    <figure className="monitor" aria-label="Illustration: one sentence cleans up a raw take">
      <div className={`notch ${step >= 1 ? "on" : ""}`}>
        <span className="notch-dot" aria-hidden="true" />
        <span className="notch-text" key={step >= 1 ? "said" : "idle"}>
          {step >= 1 ? SAID : "Hold the mic, or your VoiceOS key, and say it"}
        </span>
      </div>

      <div className="take" aria-hidden="true">
        {TAKE.map(([text, kind], i) => (
          <span key={i} className={`tk ${kind} ${cleaned && kind !== "w" ? "gone" : ""}`} style={{ transitionDelay: `${i * 18}ms` }}>
            {kind === "p" ? "" : text}
          </span>
        ))}
      </div>
      <div className={`cap-demo ${captioned ? "on" : ""}`} aria-hidden="true">
        <span>A FREE,</span> <b>VOICE-FIRST</b> <span>VIDEO EDITOR</span>
      </div>

      <ol className="did">
        {STEPS.map((label, i) => (
          <li key={label} className={step >= i + 2 ? "in" : ""}>
            {label}
          </li>
        ))}
      </ol>

      <figcaption className="monitor-foot">
        <span className="dim">Illustration of the steps the studio runs and reports.</span>
        <span className="dim">One undo reverses all of it.</span>
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ page */

export default function Landing() {
  return (
    <div className="landing">
      <header className="nav">
        <Link href="/" aria-label="Cut! home">
          <Logo size={24} />
        </Link>
        <nav>
          <a href="#how">How it works</a>
          <a href="#say">What to say</a>
          <a href="#setup">Set up</a>
        </nav>
        <Link href="/studio" className="btn btn-primary btn-sm">Open the studio</Link>
      </header>

      <section className="hero">
        <h1>
          <span>Stop editing.</span> <span>Start directing.</span>
        </h1>
        <div className="hero-copy">
          <p className="lede">
            Cut! is a free video editor you talk to. Say what you want and it removes the pauses and filler words, adds
            captions and exports a checked MP4. It runs on your computer: no account, no API key, no watermark.
          </p>
          <div className="hero-actions">
            <Link href="/studio" className="btn btn-primary">Open the studio</Link>
            <a href="#setup" className="btn btn-quiet">Set it up</a>
          </div>
        </div>
        <Illustration />
      </section>

      <section className="how" id="how">
        <div className="section-head">
          <h2>One sentence, every step</h2>
          <p className="dim">
            Cut! reads your recording on your own computer, turns your sentence into a short plan, and runs it as a
            single step you can undo. If any part of what you said isn't clear, it changes nothing and tells you which
            part.
          </p>
        </div>
        <div className="how-grid">
          <div>
            <h3>Say it</h3>
            <p className="dim">
              Jobs you'd otherwise listen through and click through: cleaning up a whole take, removing the part where
              you introduce yourself, opening on your best line, captions, export.
            </p>
          </div>
          <div>
            <h3>Press it</h3>
            <p className="dim">
              Small things stay on the keyboard, where they're faster: Space plays, Ctrl+Z undoes, B compares with the
              original, a click on a word jumps to it.
            </p>
          </div>
          <div>
            <h3>Check it</h3>
            <p className="dim">
              Removed words are struck through in the transcript, every join is marked on the timeline, and each export
              is checked with ffprobe before it's listed. Your original file is never changed.
            </p>
          </div>
        </div>
      </section>

      <section className="say" id="say">
        <div className="section-head">
          <h2>What to say</h2>
          <p className="dim">These phrasings are covered by Cut!'s tests. Type them, say them in the studio, or say them to VoiceOS from any app.</p>
        </div>
        <ul className="say-list">
          {EXAMPLES.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </section>

      <section className="setup" id="setup">
        <div className="section-head">
          <h2>Set up</h2>
        </div>
        <ol className="steps">
          <li>
            <h3>Start Cut!</h3>
            <p className="dim">
              Run <code>scripts\dev.ps1</code> on Windows or <code>scripts/dev.sh</code> on a Mac. The first run
              installs everything and downloads the speech model once (about 145 MB); after that it works offline.
            </p>
          </li>
          <li>
            <h3>Open the studio</h3>
            <p className="dim">
              Drop in a video, or say “Clean up my latest recording…”. Hold the mic button (or V) to talk, or just type.
            </p>
          </li>
          <li>
            <h3>Add VoiceOS, if you like</h3>
            <p className="dim">
              Optional: in <code>voiceos-integration</code>, run <code>bun install-voiceos.ts</code> to direct Cut! from
              any app with your VoiceOS key.
            </p>
          </li>
        </ol>
        <Link href="/studio" className="btn btn-primary">Open the studio</Link>
      </section>

      <footer className="foot">
        <Logo size={18} />
        <span className="dim small">Free to use. Your footage stays on your computer. Built for Terminal X26.</span>
      </footer>
    </div>
  );
}
