"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { confettiFrom } from "../../lib/confetti";
import Logo from "../brand/Logo";
import Mascot from "../brand/Mascot";
import DemoReel from "./DemoReel";

/* ------------------------------------------------------------------ helpers */

function Reveal({ children, delay = 0, className = "" }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setInView(true), { threshold: 0.15 });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className={`reveal ${inView ? "in" : ""} ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

function StartButton({ children, big = false }: { children: ReactNode; big?: boolean }) {
  const router = useRouter();
  const ref = useRef<HTMLAnchorElement>(null);
  return (
    <a
      ref={ref}
      href="/studio"
      className={`btn btn-sun ${big ? "btn-xl" : ""}`}
      onClick={(e) => {
        e.preventDefault();
        confettiFrom(ref.current, 90);
        setTimeout(() => router.push("/studio"), 450);
      }}
    >
      {children}
    </a>
  );
}

/* ------------------------------------------------------------------ data */

const MARQUEE = [
  "Cut.", "Zoom here.", "Slow-mo this.", "Kill the dead air.", "Make this the hook.", "Caption “bro what” here.",
  "Earlier.", "Make it vertical.", "Do my usual.", "Export for TikTok.", "Delete this part.", "From the top.",
];

const DECK: Record<string, Array<{ say: string; does: string; icon: string }>> = {
  "Right here": [
    { say: "Cut.", does: "Splits the clip at the exact word you were on — snapped to the gap, never mid-syllable.", icon: "✂️" },
    { say: "Zoom here.", does: "A punchy 1.3× push-in, right on the beat.", icon: "🔍" },
    { say: "Slow-mo this.", does: "Half speed for the moment that deserves it.", icon: "🐢" },
    { say: "Caption “bro what” here.", does: "Pops your text on screen at this exact moment.", icon: "💬" },
    { say: "Earlier.", does: "Landed a hair late? Nudges your last edit back.", icon: "⏪" },
  ],
  "Whole video": [
    { say: "Remove the dead air and filler words.", does: "Strips filler words and long pauses across the whole take.", icon: "✨" },
    { say: "Find where I talk about the price.", does: "Jumps straight to it. No scrubbing.", icon: "📍" },
    { say: "TikTok captions, yellow on punchlines.", does: "Word-by-word captions with the payoff words highlighted.", icon: "🟨" },
    { say: "Make it vertical.", does: "Reframes to 9:16 for TikTok, Reels and Shorts.", icon: "📱" },
    { say: "Do my usual.", does: "Replays your saved style — cleanup, captions, framing — in one go.", icon: "🪄" },
  ],
  "Point & speak": [
    { say: "Delete this.", does: "Point at a word or sentence in the transcript. Gone.", icon: "👉" },
    { say: "Make this the hook.", does: "Point at your best line — it moves to the very first second.", icon: "🪝" },
    { say: "Bigger. Make this red.", does: "Point at a caption and restyle it out loud.", icon: "🎨" },
    { say: "Speed this up.", does: "Point at a clip on the timeline to speed it up.", icon: "⚡" },
  ],
};

const FAQ = [
  ["Do I need to learn anything?", "Nope. If you can say “cut,” you can edit. The studio shows a cheat sheet, and every edit can be undone by saying “undo.”"],
  ["How does it hear me?", "Through VoiceOS, the voice layer for your Mac. Install the Cut! integration once, hold your talk key, and speak. No VoiceOS yet? Type commands into the studio instead."],
  ["Will my cuts land late? I talk slower than I think.", "Cut! rewinds by exactly how long you spoke, then snaps to the nearest gap between words. Still off? Say “earlier” or “later.”"],
  ["Where does my footage go?", "It stays on your machine. Only the audio is sent for transcription, to the provider you choose — or none at all, with on-device transcription."],
  ["What can I export?", "Ready-to-post MP4s: 1080×1920 for TikTok, Reels and Shorts, or widescreen for YouTube — captions burned in."],
  ["Does it work on Windows?", "The editor and engine do. VoiceOS integrations are Mac-first today."],
];

/* ------------------------------------------------------------------ page */

export default function Landing() {
  const [tab, setTab] = useState<keyof typeof DECK>("Right here");
  const [active, setActive] = useState(0);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <div className="landing">
      {/* ---------------------------------------------------------- nav */}
      <header className={`l-nav ${scrolled ? "scrolled" : ""}`}>
        <Link href="/" className="l-logo" aria-label="Cut! home">
          <Logo size={36} />
        </Link>
        <nav className="l-links">
          <a href="#how">How it works</a>
          <a href="#commands">Commands</a>
          <a href="#voiceos">VoiceOS</a>
          <a href="#faq">FAQ</a>
        </nav>
        <Link href="/studio" className="btn btn-ink btn-sm">Open the studio →</Link>
      </header>

      {/* ---------------------------------------------------------- hero */}
      <section className="hero">
        <div className="hero-copy">
          <Reveal>
            <span className="eyebrow">
              <span className="pulse" /> Voice-directed video editing · built on VoiceOS
            </span>
          </Reveal>
          <Reveal delay={80}>
            <h1>
              Yell <span className="scribble">“Cut!”</span>
              <br />
              It’s cut.
            </h1>
          </Reveal>
          <Reveal delay={160}>
            <p className="lead">
              Cut! is the video editor you <b>direct out loud</b>. Hit play, talk like a director — <i>“zoom here,”</i>{" "}
              <i>“kill the dead air,”</i> <i>“make this the hook”</i> — and watch your edit happen as it plays.
              No timeline. No shortcuts. No lost weekends.
            </p>
          </Reveal>
          <Reveal delay={240} className="hero-ctas">
            <StartButton>Start directing — free</StartButton>
            <a href="#how" className="btn btn-ghost">See how it works ↓</a>
          </Reveal>
          <Reveal delay={320}>
            <ul className="hero-proof">
              <li><b>0</b> shortcuts to learn</li>
              <li><b>1</b> sentence per edit</li>
              <li><b>9:16</b> ready to post</li>
            </ul>
          </Reveal>
        </div>
        <Reveal delay={120} className="hero-reel">
          <DemoReel />
          <span className="sticker s1">no mouse 🙅</span>
          <span className="sticker s2">snaps to words ✨</span>
        </Reveal>
      </section>

      {/* ---------------------------------------------------------- marquee */}
      <div className="marquee" aria-hidden>
        <div className="marquee-track">
          {[...MARQUEE, ...MARQUEE].map((m, i) => (
            <span key={i}>
              “{m}” <i>✦</i>
            </span>
          ))}
        </div>
      </div>

      {/* ---------------------------------------------------------- problem */}
      <section className="problem">
        <Reveal>
          <h2>
            Editing shouldn’t take longer
            <br />
            than <span className="hl">filming.</span>
          </h2>
        </Reveal>
        <Reveal delay={80}>
          <p className="section-lead">
            Creators report spending around <b>20 hours a week</b> planning, filming and editing.<sup>¹</sup> Most of
            the editing is tiny decisions — cut here, zoom there, caption this — that take a second to say and minutes
            to do.
          </p>
        </Reveal>
        <div className="vs">
          <Reveal className="vs-card old">
            <h3>The old way</h3>
            <ul>
              <li>Scrub. Squint. Scrub back.</li>
              <li>Find the split tool. Split. Miss by 3 frames.</li>
              <li>Keyframe a zoom. Ease it. Undo. Again.</li>
              <li>Hand-time every caption word.</li>
              <li>Export. Spot a stumble. Start over.</li>
            </ul>
            <div className="vs-clock">⏰ 2 hours</div>
          </Reveal>
          <Reveal delay={120} className="vs-card new">
            <h3>The Cut! way</h3>
            <ul>
              <li>“Action.”</li>
              <li>“Cut.” “Zoom here.” “Slow-mo this.”</li>
              <li>“Kill the dead air.”</li>
              <li>“Captions, yellow on punchlines.”</li>
              <li>“Export for TikTok.”</li>
            </ul>
            <div className="vs-clock">⚡ one playthrough</div>
            <Mascot size={92} mood="cheer" className="vs-clappy" />
          </Reveal>
        </div>
      </section>

      {/* ---------------------------------------------------------- how */}
      <section className="how" id="how">
        <Reveal>
          <h2>Three steps. Zero timeline.</h2>
        </Reveal>
        <div className="steps">
          {[
            { n: "1", t: "Drop your raw take", d: "Rambly, long, full of filler words — perfect. Cut! transcribes every word with its exact timing.", art: <ArtDrop /> },
            { n: "2", t: "Press play — or say “Action”", d: "The preview is live. Every edit you speak shows up instantly; nothing re-renders.", art: <ArtPlay /> },
            { n: "3", t: "Direct out loud", d: "Say what you want, the moment you see it. Cut! knows exactly where “here” is.", art: <ArtDirect /> },
          ].map((s, i) => (
            <Reveal key={s.n} delay={i * 110} className="step">
              <div className="step-art">{s.art}</div>
              <span className="step-n">{s.n}</span>
              <h3>{s.t}</h3>
              <p>{s.d}</p>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------------------------------------------------------- commands */}
      <section className="commands" id="commands">
        <Reveal>
          <h2>Your new crew speaks human.</h2>
          <p className="section-lead">Tap a command to see what it does. Then go say it.</p>
        </Reveal>
        <Reveal delay={80} className="deck">
          <div className="deck-tabs" role="tablist">
            {(Object.keys(DECK) as Array<keyof typeof DECK>).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                className={tab === k ? "on" : ""}
                onClick={() => {
                  setTab(k);
                  setActive(0);
                }}
              >
                {k}
              </button>
            ))}
          </div>
          <div className="deck-body">
            <div className="deck-list">
              {DECK[tab].map((c, i) => (
                <button key={c.say} className={`cmd-chip ${i === active ? "on" : ""}`} onClick={() => setActive(i)} onMouseEnter={() => setActive(i)}>
                  <span className="cmd-chip-icon">{c.icon}</span>“{c.say}”
                </button>
              ))}
            </div>
            <div className="deck-preview" key={`${tab}-${active}`}>
              <div className="deck-mic">🎙️</div>
              <div className="deck-say">“{DECK[tab][active].say}”</div>
              <div className="deck-arrow">↓</div>
              <div className="deck-does">
                <span className="deck-icon">{DECK[tab][active].icon}</span>
                {DECK[tab][active].does}
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ---------------------------------------------------------- features bento */}
      <section className="bento-wrap">
        <Reveal>
          <h2>Small magic, everywhere.</h2>
        </Reveal>
        <div className="bento">
          <Reveal className="tile t-snap">
            <Waveform />
            <h3>Snaps to the word</h3>
            <p>You speak a beat after you mean it. Cut! rewinds by your sentence length and lands between words.</p>
          </Reveal>
          <Reveal delay={60} className="tile t-instant">
            <div className="instant-meter"><span /></div>
            <h3>Instant preview</h3>
            <p>Edits appear while it plays. Rendering waits for export.</p>
          </Reveal>
          <Reveal delay={120} className="tile t-captions">
            <div className="cap-demo">WAIT FOR <em>IT</em></div>
            <h3>Captions that know the punchline</h3>
            <p>Word-by-word, with the payoff words highlighted automatically.</p>
          </Reveal>
          <Reveal delay={60} className="tile t-hook">
            <div className="hook-demo"><span className="hk b" /><span className="hk a" /><span className="hk c" /></div>
            <h3>Hook in one sentence</h3>
            <p>Point at your best line and say “make this the hook.”</p>
          </Reveal>
          <Reveal delay={120} className="tile t-usual">
            <div className="usual-demo">🪄</div>
            <h3>“Do my usual.”</h3>
            <p>Cut! notices your habits and saves them as your style.</p>
          </Reveal>
          <Reveal delay={180} className="tile t-undo">
            <div className="undo-demo">🔄</div>
            <div>
              <h3>Undo anything</h3>
              <p>Every edit is reversible. Say “undo.” Changed your mind again? “Redo.” Nothing is ever lost.</p>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ---------------------------------------------------------- before / after */}
      <BeforeAfter />

      {/* ---------------------------------------------------------- voiceos */}
      <section className="voiceos" id="voiceos">
        <Reveal className="vo-copy">
          <span className="eyebrow dark">Built on VoiceOS</span>
          <h2>Lives in your Mac’s notch.</h2>
          <p>
            Cut! plugs into <b>VoiceOS</b>, the voice layer for your Mac. Hold your talk key from anywhere, speak, and
            a little card in the notch confirms every edit. Short commands like “cut” skip the AI round-trip entirely,
            so they land on time.
          </p>
          <ul className="vo-list">
            <li>⚡ Instant commands for “cut,” “zoom,” “undo”</li>
            <li>🃏 Confirmation cards before big changes</li>
            <li>🔔 “Your TikTok is ready” — with Play and Show in Finder</li>
          </ul>
        </Reveal>
        <Reveal delay={120} className="vo-art">
          <NotchDemo />
        </Reveal>
      </section>

      {/* ---------------------------------------------------------- faq */}
      <section className="faq" id="faq">
        <Reveal>
          <h2>Questions, answered.</h2>
        </Reveal>
        <div className="faq-list">
          {FAQ.map(([q, a], i) => (
            <Reveal key={q} delay={i * 50}>
              <details>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------------------------------------------------------- final cta */}
      <section className="final">
        <Reveal className="final-card">
          <Mascot size={150} mood="snap" className="final-clappy" />
          <h2>Lights. Camera. <span className="scribble">Talk.</span></h2>
          <p>Your next video is one playthrough away.</p>
          <StartButton big>Open the studio — it’s free</StartButton>
        </Reveal>
      </section>

      <footer className="l-foot">
        <Logo size={26} />
        <span>Built for Terminal X26 · Powered by VoiceOS</span>
        <span className="fine">¹ Manychat 2026 Creator Report: creators report ~20 hours a week planning, filming and editing.</span>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ section components */

function BeforeAfter() {
  const ref = useRef<HTMLDivElement>(null);
  const [go, setGo] = useState(false);
  const [secs, setSecs] = useState(112);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setGo(true), { threshold: 0.4 });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!go) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 1600);
      const eased = 1 - Math.pow(1 - p, 3);
      setSecs(Math.round(112 - eased * (112 - 38)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [go]);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return (
    <section className="ba" ref={ref}>
      <Reveal>
        <h2>From rambling to <span className="hl">ready.</span></h2>
      </Reveal>
      <div className={`ba-board ${go ? "go" : ""}`}>
        <div className="ba-row">
          <span className="ba-label">Raw take</span>
          <div className="ba-bar raw">
            {Array.from({ length: 14 }).map((_, i) => (
              <span key={i} className={i % 3 === 1 ? "dead" : i % 5 === 3 ? "filler" : "talk"} />
            ))}
          </div>
          <span className="ba-time">1:52</span>
        </div>
        <div className="ba-row">
          <span className="ba-label">After 5 sentences</span>
          <div className="ba-bar cut">
            {Array.from({ length: 8 }).map((_, i) => (
              <span key={i} className={i === 0 ? "hook" : "talk"} />
            ))}
          </div>
          <span className="ba-time big">{fmt(secs)}</span>
        </div>
        <p className="ba-note">Illustrative edit. Your mileage depends on how much you ramble. (We all ramble.)</p>
      </div>
    </section>
  );
}

function NotchDemo() {
  const cards = [
    { title: "Cut!", trail: "Cut", rows: [["At", "0:12.4"], ["Snapped to", "gap"]] },
    { title: "Cut!", trail: "Cleaned up", rows: [["Length", "1:52 → 0:38"], ["Fillers cut", "23"]] },
    { title: "Cut!", trail: "Exported", rows: [["Platform", "TikTok"], ["Size", "1080×1920 · 9 MB"]] },
  ];
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI((x) => (x + 1) % cards.length), 2600);
    return () => clearInterval(id);
  }, [cards.length]);
  const c = cards[i];
  return (
    <div className="mac">
      <div className="mac-screen">
        <div className="notch" />
        <div className="glance" key={i}>
          <div className="glance-head">
            <span className="glance-icon">⚡</span>
            <b>{c.title}</b>
            <span className="glance-trail">{c.trail}</span>
          </div>
          {c.rows.map(([k, v]) => (
            <div className="glance-row" key={k}>
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
        <div className="mac-editor">
          <div className="me-frame" />
          <div className="me-track">
            <span /><span /><span /><span />
          </div>
        </div>
      </div>
      <div className="mac-base" />
    </div>
  );
}

function Waveform() {
  return (
    <div className="wave" aria-hidden>
      {Array.from({ length: 34 }).map((_, i) => (
        <span key={i} style={{ height: `${Math.round(18 + Math.abs(Math.sin(i * 1.7)) * 62)}%`, animationDelay: `${i * 40}ms` }} />
      ))}
      <i className="wave-cut" />
    </div>
  );
}

function ArtDrop() {
  return (
    <svg viewBox="0 0 160 110" aria-hidden>
      <rect x="20" y="30" width="120" height="70" rx="14" fill="#FFF8E7" stroke="#0E0D12" strokeWidth="4" strokeDasharray="10 8" />
      <g className="art-bob">
        <rect x="52" y="8" width="56" height="40" rx="8" fill="#5B8CFF" stroke="#0E0D12" strokeWidth="4" />
        <path d="M74 20 l14 8 -14 8z" fill="#FFD400" stroke="#0E0D12" strokeWidth="3" strokeLinejoin="round" />
      </g>
      <path d="M80 58 v22 M70 70 l10 10 10 -10" stroke="#0E0D12" strokeWidth="4" fill="none" strokeLinecap="round" />
    </svg>
  );
}

function ArtPlay() {
  return (
    <svg viewBox="0 0 160 110" aria-hidden>
      <rect x="14" y="14" width="132" height="76" rx="12" fill="#17151f" stroke="#0E0D12" strokeWidth="4" />
      <circle className="art-pulse" cx="80" cy="52" r="24" fill="#FFD400" stroke="#0E0D12" strokeWidth="4" />
      <path d="M73 40 l20 12 -20 12z" fill="#0E0D12" />
      <rect x="24" y="96" width="112" height="8" rx="4" fill="#0E0D12" />
      <rect className="art-progress" x="24" y="96" width="40" height="8" rx="4" fill="#FF5A36" />
    </svg>
  );
}

function ArtDirect() {
  return (
    <svg viewBox="0 0 160 110" aria-hidden>
      <path d="M30 22 h92 a10 10 0 0 1 10 10 v26 a10 10 0 0 1 -10 10 h-58 l-16 14 v-14 h-18 a10 10 0 0 1 -10 -10 v-26 a10 10 0 0 1 10 -10z" fill="#FFD400" stroke="#0E0D12" strokeWidth="4" strokeLinejoin="round" />
      <text x="76" y="52" textAnchor="middle" fontSize="20" fontWeight="900" fill="#0E0D12" fontFamily="inherit">“CUT!”</text>
      <g className="art-wiggle">
        <rect x="120" y="70" width="18" height="30" rx="9" fill="#FF5A36" stroke="#0E0D12" strokeWidth="4" />
        <path d="M114 88 a15 15 0 0 0 30 0 M129 103 v6" stroke="#0E0D12" strokeWidth="4" fill="none" strokeLinecap="round" />
      </g>
    </svg>
  );
}
