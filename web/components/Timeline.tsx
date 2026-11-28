"use client";

import { fmt } from "../lib/api";
import type { EditList, HoverTarget, Plan } from "../lib/types";

interface Props {
  plan: Plan;
  editlist: EditList;
  out: number;
  focus?: HoverTarget;
  onSeekOut: (o: number) => void;
  sendHover: (t: HoverTarget) => void;
}

const CLIP_HUES = [212, 168, 266, 32, 330, 120, 190, 48];

function srcToOut(plan: Plan, t: number): number | null {
  for (const p of plan.pieces) {
    if (t >= p.src_start - 1e-3 && t <= p.src_end + 1e-3) return p.out_start + (t - p.src_start) / p.rate;
  }
  return null;
}

/** Output-order timeline: one block per piece, colored by clip (the spans between your cuts). */
export default function Timeline({ plan, editlist, out, focus, onSeekOut, sendHover }: Props) {
  const total = Math.max(plan.out_duration, 0.001);
  const pct = (t: number) => `${(t / total) * 100}%`;
  const removedSeconds = editlist.duration - plan.pieces.reduce((a, p) => a + (p.src_end - p.src_start), 0);
  const hook = editlist.edits.find((e) => e.type === "move");

  return (
    <div className="timeline" onMouseLeave={() => sendHover(null)}>
      <div className="timeline-meta">
        <span>{fmt(out)}</span>
        <span className="dim">
          {plan.pieces.length} pieces · {new Set(plan.pieces.map((p) => p.clip)).size} clips
          {removedSeconds > 0.05 ? ` · ${removedSeconds.toFixed(1)}s cut` : ""}
        </span>
        <span>{fmt(plan.out_duration)}</span>
      </div>
      <div
        className="track"
        onClick={(e) => {
          const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
          onSeekOut(((e.clientX - r.left) / r.width) * total);
        }}
      >
        {plan.pieces.map((p) => {
          const hue = CLIP_HUES[p.clip % CLIP_HUES.length];
          const isHook = hook && p.src_start >= (hook.start as number) - 1e-3 && p.src_end <= (hook.end as number) + 1e-3;
          return (
            <div
              key={`${p.index}-${p.src_start}`}
              className={`piece ${p.rate < 1 ? "slow" : p.rate > 1 ? "fast" : ""} ${isHook ? "hook" : ""} ${focus?.kind === "clip" && focus.index === p.clip ? "focused" : ""}`}
              style={{
                left: pct(p.out_start),
                width: pct(p.out_end - p.out_start),
                background: `hsl(${hue} 55% ${p.zoom > 1 ? 52 : 38}%)`,
              }}
              onMouseEnter={() => sendHover({ kind: "clip", index: p.clip })}
              title={`Clip ${p.clip + 1} · ${fmt(p.src_start)}–${fmt(p.src_end)}${p.rate !== 1 ? ` · ${p.rate}×` : ""}${p.zoom > 1 ? ` · zoom ${p.zoom}×` : ""}`}
            >
              {isHook && p.out_start === 0 && <span className="tag">HOOK</span>}
              {p.zoom > 1 && <span className="tag">ZOOM</span>}
              {p.rate !== 1 && <span className="tag">{p.rate}×</span>}
            </div>
          );
        })}
        {editlist.markers.map((m) => {
          const o = srcToOut(plan, m.at);
          return o === null ? null : (
            <div key={m.id} className="marker" style={{ left: pct(o) }} title={m.label}>
              <span>★</span>
            </div>
          );
        })}
        <div className="playhead" style={{ left: pct(out) }} />
      </div>
      <div className="caption-track">
        {plan.captions
          .filter((c) => c.kind === "manual" || c.parts.some((x) => x.hl))
          .map((c) => (
            <div
              key={`${c.id}-${c.out_start}`}
              className={`cap-chip ${c.kind}`}
              style={{ left: pct(c.out_start), width: pct(Math.max(c.out_end - c.out_start, total * 0.004)) }}
              onMouseEnter={() => sendHover({ kind: "caption", id: c.id })}
            />
          ))}
      </div>
    </div>
  );
}
