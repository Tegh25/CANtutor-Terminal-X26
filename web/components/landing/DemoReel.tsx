"use client";

import { useEffect, useRef, useState } from "react";
import { confettiFrom } from "../../lib/confetti";
import Mascot, { type Mood } from "../brand/Mascot";

interface Step {
  say: string;
  sticker: string;
  mood: Mood;
}

const STEPS: Step[] = [
  { say: "Action!", sticker: "🎬 ROLLING", mood: "talk" },
  { say: "Cut.", sticker: "✂️ CUT", mood: "snap" },
  { say: "Zoom here.", sticker: "🔍 ZOOM", mood: "talk" },
  { say: "Kill the dead air.", sticker: "✨ 1:52 → 0:38", mood: "think" },
  { say: "Captions. Yellow on punchlines.", sticker: "💬 CAPTIONS", mood: "talk" },
  { say: "Make it vertical.", sticker: "📱 9:16", mood: "talk" },
  { say: "Export for TikTok.", sticker: "🎉 EXPORTED", mood: "cheer" },
];

const STEP_MS = 2300;

/** The landing page's living demo: one voice-directed edit, start to finish, on loop. */
export default function DemoReel() {
  const [step, setStep] = useState(0);
  const [visible, setVisible] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setReducedMotion(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.35 });
    if (card.current) io.observe(card.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || reducedMotion) return;
    const id = setTimeout(() => setStep((s) => (s + 1) % STEPS.length), step === STEPS.length - 1 ? 3400 : STEP_MS);
    return () => clearTimeout(id);
  }, [step, visible, reducedMotion]);

  useEffect(() => {
    if (step === STEPS.length - 1 && visible) confettiFrom(card.current, 70);
  }, [step, visible]);

  const s = reducedMotion ? STEPS.length - 1 : step;
  const cut = s >= 1;
  const zoomed = s === 2;
  const tight = s >= 3;
  const captions = s >= 4;
  const vertical = s >= 5;
  const done = s === 6;

  return (
    <div className="reel" ref={card} aria-label="Animated demo of editing a video by voice">
      <div className="reel-chrome">
        <span className="dot r" />
        <span className="dot y" />
        <span className="dot g" />
        <span className="reel-title">Cut! Studio — my_raw_take.mov</span>
        <span className={`rec ${s === 0 ? "on" : ""}`}>● REC</span>
      </div>

      <div className="reel-body">
        <div className="reel-stage">
          <div className={`reel-frame ${vertical ? "vertical" : ""}`}>
            <div className={`scene ${zoomed ? "zoomed" : ""}`}>
              <Creator talking={!done} />
              <div className="scene-sun" />
              <div className="scene-hill a" />
              <div className="scene-hill b" />
            </div>
            {captions && (
              <div className="reel-caption" key={s}>
                THIS IS <em>INSANE</em>
              </div>
            )}
            <div key={`st-${s}`} className="reel-sticker">{STEPS[s].sticker}</div>
          </div>
        </div>

        <div className="reel-side">
          <div className="you">
            <span className="you-avatar">🎙️</span>
            <div key={`say-${s}`} className="bubble">
              “{STEPS[s].say}”
            </div>
          </div>
          <div className="clappy-dock">
            <Mascot size={86} mood={STEPS[s].mood} key={`m-${s}`} />
            <span className="clappy-says">{done ? "That's a wrap!" : s === 1 ? "Snap!" : "On it."}</span>
          </div>
        </div>
      </div>

      <div className="reel-timeline">
        <div className="tl-track">
          <span className="tl-piece p1" style={{ flex: tight ? 3 : 3 }} />
          {!tight && <span className="tl-gap" style={{ flex: 1.4 }} />}
          <span className={`tl-piece p2 ${cut ? "split" : ""}`} style={{ flex: 4 }} />
          {!tight && <span className="tl-gap" style={{ flex: 1.1 }} />}
          <span className={`tl-piece p3 ${s === 2 ? "zoomy" : ""}`} style={{ flex: 3 }} />
          {!tight && <span className="tl-gap" style={{ flex: 1.6 }} />}
          <span className="tl-piece p4" style={{ flex: 2 }} />
          <span className="tl-head" style={{ left: `${(s / (STEPS.length - 1)) * 92 + 4}%` }} />
        </div>
        <div className="tl-meta">
          <span>{tight ? "0:38" : "1:52"}</span>
          <span className="tl-steps">
            {STEPS.map((_, i) => (
              <i key={i} className={i <= s ? "on" : ""} />
            ))}
          </span>
          <span>{vertical ? "9:16 · TikTok" : "16:9"}</span>
        </div>
      </div>
    </div>
  );
}

function Creator({ talking }: { talking: boolean }) {
  return (
    <svg className="creator" viewBox="0 0 160 160" aria-hidden>
      <path d="M30 160 q50 -70 100 0" fill="#5B8CFF" stroke="#0E0D12" strokeWidth="4" />
      <path d="M62 112 h36 v18 h-36z" fill="#F2B591" stroke="#0E0D12" strokeWidth="4" />
      <circle cx="80" cy="78" r="38" fill="#F2B591" stroke="#0E0D12" strokeWidth="4" />
      <path d="M42 74 q2 -42 40 -40 q36 2 36 40 q-10 -18 -36 -20 q-26 4 -40 20z" fill="#2B1D3A" stroke="#0E0D12" strokeWidth="4" />
      <circle cx="66" cy="82" r="4.5" fill="#0E0D12" />
      <circle cx="94" cy="82" r="4.5" fill="#0E0D12" />
      <circle cx="58" cy="94" r="5" fill="#FF5A36" opacity=".45" />
      <circle cx="102" cy="94" r="5" fill="#FF5A36" opacity=".45" />
      <ellipse className={talking ? "creator-mouth talking" : "creator-mouth"} cx="80" cy="99" rx="8" ry="5" fill="#0E0D12" />
      <rect x="112" y="98" width="10" height="34" rx="5" fill="#0E0D12" transform="rotate(-18 117 115)" />
      <circle cx="124" cy="92" r="9" fill="#FFD400" stroke="#0E0D12" strokeWidth="4" />
    </svg>
  );
}
