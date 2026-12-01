"""Compare the cleanup's rhythm on real recordings: old cut rules vs. the pacing in cut/pacing.py.

    python -m quality.pacing_eval take1.mp4 [take2.mp4 ...] [--json out.json]

For each take (transcribed locally, hesitations recovered) it reports, per style:
  jumps       cuts inside the take (each one is a visible jump in the picture)
  removed     seconds removed
  pauses      the pauses left between words, shortest / median / longest
  voice cut   seconds of voiced sound cut outside hesitations (should be ~0)
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cut import fillers, pacing, transcribe  # noqa: E402
from cut.timeline import is_filler  # noqa: E402
from quality.fillers_eval import old_cuts  # noqa: E402

SR = 16000


def describe(cuts: list[list[float]], words: list[dict], samples: np.ndarray) -> dict:
    duration = samples.size / SR
    rms = fillers.frame_rms(samples)
    voice = rms > fillers.voice_threshold(rms)
    hesitation = np.zeros(voice.size, bool)
    for w in words:
        if is_filler(w["text"]):
            hesitation[int(w["start"] * 100): int(w["end"] * 100) + 1] = True
    removed = np.zeros(voice.size, bool)
    for a, b in cuts:
        removed[max(0, int(round(a * 100))): int(round(b * 100))] = True
    jumps = sum(1 for a, b in cuts if a > 0.05 and b < duration - 0.05)
    # Pauses left: silent stretches of the output between two kept voiced frames.
    kept = ~removed
    out_voice = voice[kept]
    pauses, run = [], 0
    for v in out_voice:
        if v:
            if run >= 8:
                pauses.append(run / 100)
            run = 0
        else:
            run += 1
    q = (lambda p: round(float(np.percentile(pauses, p)), 2)) if pauses else (lambda p: None)
    return {"jumps": jumps, "removed": round(float(removed.sum()) / 100, 2),
            "pauses": [q(0), q(50), q(100)],
            "voice_cut": round(float((removed & voice & ~hesitation).sum()) / 100, 2)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("takes", nargs="+")
    ap.add_argument("--json")
    args = ap.parse_args()
    rows = []
    for take in args.takes:
        samples = transcribe.pcm16k(Path(take))
        words, _ = transcribe.transcribe_samples(samples)
        env = fillers.frame_rms(samples)
        pitch = fillers.features(samples)[1]
        row = {"take": Path(take).name, "seconds": round(samples.size / SR, 1),
               "old": describe(old_cuts(words, samples), words, samples)}
        for style, pace in pacing.PACES.items():
            cuts = pacing.plan_cuts(env, words, samples.size / SR, pace=pace, pitch=pitch)
            row[style] = describe([[a, b] for a, b, _ in cuts], words, samples)
        rows.append(row)
        print(json.dumps(row))
    if args.json:
        Path(args.json).write_text(json.dumps(rows, indent=1))


if __name__ == "__main__":
    main()
