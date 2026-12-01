"use client";

import { useState } from "react";
import { cancelExport } from "../lib/api";
import type { Progress } from "../lib/types";

const secs = (s: number) => (s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);

/**
 * One slow step, exactly as the backend measures it: a filling bar when it can be
 * measured, a sweeping one when it can't (never a made-up percentage), how long it has
 * taken, and the time left once there's enough to estimate it, labelled as an estimate.
 */
export default function ProgressLine({ p, compact = false }: { p: Progress; compact?: boolean }) {
  const [stopping, setStopping] = useState(false);
  const pct = p.done == null ? null : Math.floor(p.done * 100);
  const facts = [
    pct != null ? `${pct}%` : null,
    `${secs(p.elapsed)} so far`,
    p.eta != null && pct != null && pct < 99 ? `about ${secs(Math.max(1, p.eta))} left (estimate)` : null,
  ].filter(Boolean);
  return (
    <div className={`progress-line ${compact ? "compact" : ""}`} role="status" aria-live="polite">
      <div className="progress-head">
        <span className="progress-label">{p.label}</span>
        {p.cancellable && (
          <button
            type="button"
            className="progress-stop"
            disabled={stopping}
            onClick={() => {
              setStopping(true);
              void cancelExport();
            }}
          >
            {stopping ? "Stopping" : "Stop"}
          </button>
        )}
      </div>
      {pct != null ? (
        <div
          className="progress-bar"
          role="progressbar"
          aria-label={p.label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <span style={{ transform: `scaleX(${p.done})` }} />
        </div>
      ) : (
        <div className="indeterminate" aria-hidden="true">
          <span />
        </div>
      )}
      <div className="progress-facts">{facts.join(" · ")}</div>
    </div>
  );
}
