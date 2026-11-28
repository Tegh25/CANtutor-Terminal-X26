/**
 * Tiny dependency-free confetti + fireworks on a throwaway canvas.
 * Respects prefers-reduced-motion (does nothing).
 */

const PALETTE = ["#FFD400", "#FF5A36", "#5B8CFF", "#3DDC97", "#9B6BFF", "#FFF8E7"];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  color: string;
  shape: "rect" | "circle" | "star" | "spark";
  life: number;
  ttl: number;
  drag: number;
  gravity: number;
}

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let particles: Particle[] = [];
let raf = 0;

function reduced(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function ensureCanvas() {
  if (canvas) return;
  canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, { position: "fixed", inset: "0", width: "100vw", height: "100vh", pointerEvents: "none", zIndex: "9999" });
  document.body.appendChild(canvas);
  ctx = canvas.getContext("2d");
  resize();
  window.addEventListener("resize", resize);
}

function resize() {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function star(c: CanvasRenderingContext2D, r: number) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  c.closePath();
  c.fill();
}

function loop() {
  if (!ctx || !canvas) return;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  particles = particles.filter((p) => p.life < p.ttl);
  for (const p of particles) {
    p.life++;
    p.vx *= p.drag;
    p.vy = p.vy * p.drag + p.gravity;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    const alpha = Math.min(1, (p.ttl - p.life) / 25);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    if (p.shape === "rect") {
      ctx.scale(1, Math.cos(p.life * 0.25));
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
    } else if (p.shape === "circle") {
      ctx.beginPath();
      ctx.arc(0, 0, p.size / 2.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.shape === "star") {
      star(ctx, p.size / 1.6);
    } else {
      ctx.fillRect(-1.5, -p.size, 3, p.size * 2);
    }
    ctx.restore();
  }
  if (particles.length) raf = requestAnimationFrame(loop);
  else {
    cancelAnimationFrame(raf);
    raf = 0;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

function start() {
  if (!raf) raf = requestAnimationFrame(loop);
}

/** A confetti cannon from a point (viewport px). */
export function confetti(opts: { x?: number; y?: number; count?: number; spread?: number; power?: number } = {}) {
  if (typeof window === "undefined" || reduced()) return;
  ensureCanvas();
  const x = opts.x ?? window.innerWidth / 2;
  const y = opts.y ?? window.innerHeight * 0.6;
  const count = opts.count ?? 120;
  const spread = opts.spread ?? Math.PI * 0.9;
  const power = opts.power ?? 13;
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * spread;
    const speed = power * (0.45 + Math.random() * 0.75);
    const shapes: Particle["shape"][] = ["rect", "rect", "circle", "star"];
    particles.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      size: 7 + Math.random() * 7,
      color: PALETTE[(Math.random() * PALETTE.length) | 0],
      shape: shapes[(Math.random() * shapes.length) | 0],
      life: 0,
      ttl: 110 + Math.random() * 60,
      drag: 0.985,
      gravity: 0.28,
    });
  }
  start();
}

/** Fireworks: a few delayed radial bursts across the top of the screen. */
export function fireworks(bursts = 4) {
  if (typeof window === "undefined" || reduced()) return;
  ensureCanvas();
  for (let b = 0; b < bursts; b++) {
    setTimeout(() => {
      const cx = window.innerWidth * (0.2 + Math.random() * 0.6);
      const cy = window.innerHeight * (0.18 + Math.random() * 0.25);
      const color = PALETTE[(Math.random() * 5) | 0];
      for (let i = 0; i < 70; i++) {
        const a = (i / 70) * Math.PI * 2;
        const s = 4 + Math.random() * 4.5;
        particles.push({
          x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s, rot: a, vr: 0,
          size: 5 + Math.random() * 3, color: Math.random() < 0.8 ? color : "#FFF8E7",
          shape: Math.random() < 0.5 ? "spark" : "circle", life: 0, ttl: 70 + Math.random() * 30,
          drag: 0.965, gravity: 0.06,
        });
      }
      start();
    }, b * 260);
  }
}

/** Confetti from an element's center. */
export function confettiFrom(el: Element | null, count = 80) {
  if (!el) return confetti({ count });
  const r = el.getBoundingClientRect();
  confetti({ x: r.left + r.width / 2, y: r.top + r.height / 2, count });
}
