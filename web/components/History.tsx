"use client";

import { runCommand } from "../lib/api";

interface Props {
  labels: string[];
  pointer: number;
}

/**
 * Every saved state of the edit, oldest first. Click one to go back to it;
 * later steps stay available (redo) until you make a new change.
 */
export default function History({ labels, pointer }: Props) {
  return (
    <section className="history" aria-label="Edit history">
      <div className="panel-title">
        History <span className="dim small">Ctrl+Z undoes the last step</span>
      </div>
      <ol>
        {labels.map((label, i) => (
          <li key={`${i}-${label}`} className={i === pointer ? "current" : i > pointer ? "ahead" : ""}>
            <button
              type="button"
              onClick={() => i !== pointer && runCommand("restore", { step: i })}
              aria-current={i === pointer ? "step" : undefined}
              title={i === pointer ? "You are here" : i > pointer ? "Redo up to here" : "Go back to here"}
            >
              <span className="tick" aria-hidden="true" />
              <span className="label">{i === 0 ? "Original recording" : label}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
