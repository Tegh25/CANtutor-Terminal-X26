"use client";

import { fmt } from "../lib/api";
import type { EditList, HoverTarget, Plan } from "../lib/types";

interface Props {
  plan: Plan;
  editlist: EditList;
  /** "edited": the output in order. "original": the whole recording, with what was removed marked. */
  mode: "edited" | "original";
  out: number;
  src: number;
  focus?: HoverTarget;
  onSeekOut: (o: number) => void;
  onSeekSrc: (s: number) => void;
  sendHover: (t: HoverTarget) => void;
}

function srcToOut(plan: Plan, t: number): number | null {
  for (const p of plan.pieces) {
    if (t >= p.src_start - 1e-3 && t <= p.src_end + 1e-3) return p.out_start + (t - p.src_start) / p.rate;
  }
  return null;
}

const seekFromClick = (e: React.MouseEvent<HTMLDivElement>, total: number) => {
  const r = e.currentTarget.getBoundingClientRect();
  return ((e.clientX - r.left) / r.width) * total;
};

/**
 * Edited: one block per piece in output order, with an amber seam wherever Cut! joined two
 * parts of the recording. Original: the full recording, with the removed parts in amber.
 */
export default function Timeline({ plan, editlist, mode, out, src, focus, onSeekOut, onSeekSrc, sendHover }: Props) {
  const removedSeconds = Math.max(0, editlist.duration - plan.pieces.reduce((a, p) => a + (p.src_end - p.src_start), 0));
  const hook = editlist.edits.find((e) => e.type === "move");
  const seams = plan.pieces.filter((p, i) => i > 0 && Math.abs(p.src_start - plan.pieces[i - 1].src_end) > 0.02);
  const summary =
    seams.length || removedSeconds > 0.05
      ? `${seams.length} ${seams.length === 1 ? "cut" : "cuts"} · ${removedSeconds.toFixed(1)}s removed`
      : "No cuts yet";

  if (mode === "original") {
    const total = Math.max(editlist.duration, 0.001);
    const pct = (t: number) => `${(t / total) * 100}%`;
    return (
      <div className="timeline">
        <div className="timeline-meta">
          <span>{fmt(src)}</span>
          <span className="dim">Original recording · removed parts in amber</span>
          <span>{fmt(editlist.duration)}</span>
        </div>
        <div className="track" onClick={(e) => onSeekSrc(seekFromClick(e, total))}>
          <div className="piece full" style={{ left: 0, width: "100%" }} />
          {plan.removed.map(([a, b]) => (
            <div key={`${a}-${b}`} className="cutspan" style={{ left: pct(a), width: pct(Math.max(b - a, total * 0.002)) }} title={`Removed ${fmt(a)}–${fmt(b)}`} />
          ))}
          <div className="playhead" style={{ left: pct(src) }} />
        </div>
      </div>
    );
  }

  const total = Math.max(plan.out_duration, 0.001);
  const pct = (t: number) => `${(t / total) * 100}%`;
  const autoCaps = plan.captions.filter((c) => c.kind === "auto");
  return (
    <div className="timeline" onMouseLeave={() => sendHover(null)}>
      <div className="timeline-meta">
        <span>{fmt(out)}</span>
        <span className="dim">{summary}</span>
        <span>{fmt(plan.out_duration)}</span>
      </div>
      <div className="track" onClick={(e) => onSeekOut(seekFromClick(e, total))}>
        {plan.pieces.map((p) => {
          const isHook = hook && p.src_start >= (hook.start as number) - 1e-3 && p.src_end <= (hook.end as number) + 1e-3;
          return (
            <div
              key={`${p.index}-${p.src_start}`}
              className={`piece ${p.clip % 2 ? "alt" : ""} ${p.zoom >= 1.15 ? "zoomed" : ""} ${p.rate < 1 ? "slow" : p.rate > 1 ? "fast" : ""} ${isHook ? "hook" : ""} ${focus?.kind === "clip" && focus.index === p.clip ? "focused" : ""}`}
              style={{ left: pct(p.out_start), width: `calc(${pct(p.out_end - p.out_start)} - 1px)` }}
              onMouseEnter={() => sendHover({ kind: "clip", index: p.clip })}
              title={`${fmt(p.src_start)}–${fmt(p.src_end)} of the recording${p.rate !== 1 ? ` · ${p.rate}×` : ""}${p.zoom > 1 ? ` · zoom ${p.zoom}×` : ""}`}
            >
              {isHook && p.out_start === 0 && <span className="tag">Hook</span>}
              {p.rate !== 1 && <span className="tag">{p.rate}×</span>}
            </div>
          );
        })}
        {seams.map((p) => (
          <div key={`seam-${p.out_start}`} className="seam" style={{ left: pct(p.out_start) }} aria-hidden="true" />
        ))}
        {editlist.markers.map((m) => {
          const o = srcToOut(plan, m.at);
          return o === null ? null : <div key={m.id} className="marker" style={{ left: pct(o) }} title={m.label} />;
        })}
        <div className="playhead" style={{ left: pct(out) }} />
      </div>
      <div className="caption-track" aria-hidden="true">
        {autoCaps.length > 0 && (
          <div
            className="cap-line"
            title="Word-by-word captions"
            style={{ left: pct(autoCaps[0].out_start), width: pct(autoCaps[autoCaps.length - 1].out_end - autoCaps[0].out_start) }}
          />
        )}
        {plan.captions
          .filter((c) => c.kind === "manual")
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
