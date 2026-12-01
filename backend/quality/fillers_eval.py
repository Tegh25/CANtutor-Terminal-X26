"""Measure filler-word detection on real speech: recall, precision, and speech damage.

    python -m quality.fillers_eval manifest.json [--out results.json] [--variants 5]

The manifest names media on this machine (media never goes in the repo):

    {
      "real":   [{"audio": "take.mp4", "fillers": [[1.21, 1.98], [4.24, 4.85]]}],
      "voices": ["clean-take.mp4"],
      "filler_clips": [{"audio": "take.mp4", "span": [1.21, 1.98]}]
    }

"real" items are recordings with hand-marked hesitations. For "voices" (speech with no
hesitations) the script builds test takes by splicing the "filler_clips" (real
hesitations cut from real recordings) between words, with and without pauses around
them, so the true positions are known exactly. Hesitations glued to a word with no pause
are the hardest case and are reported separately.

Each take is transcribed once; the first-pass words are scored ("before"), then the
recovery pass in cut/fillers.py runs on the same words ("after").
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cut import fillers, pacing, transcribe  # noqa: E402
from cut.timeline import is_filler  # noqa: E402

SR = 16000
PATTERNS = [(0.0, 0.0), (0.0, 0.35), (0.35, 0.0), (0.15, 0.15), (0.4, 0.4)]  # pause before/after


def overlap(a: list[float], b: list[float]) -> float:
    return max(0.0, min(a[1], b[1]) - max(a[0], b[0]))


def old_cuts(words: list[dict], samples: np.ndarray) -> list[list[float]]:
    """The cleanup as it shipped before the pacing rewrite: each filler word ±30 ms, and
    pauses of 0.6 s or more (ffmpeg's -35 dB silence, or gaps between words) cut down to
    0.15 s each side."""
    cuts = [[w["start"] - 0.03, w["end"] + 0.03] for w in words if is_filler(w["text"])]
    rms = fillers.frame_rms(samples)
    quiet = rms < 10 ** (-35 / 20)
    i = 0
    while i < quiet.size:
        if quiet[i]:
            j = i
            while j < quiet.size and quiet[j]:
                j += 1
            if (j - i) / 100 >= 0.6:
                cuts.append([i / 100 + 0.15, j / 100 - 0.15])
            i = j
        else:
            i += 1
    for w, nxt in zip(words, words[1:]):
        if nxt["start"] - w["end"] >= 0.6:
            cuts.append([w["end"] + 0.15, nxt["start"] - 0.15])
    return cuts


def score(words: list[dict], truth: list[list[float]], speech: list | None, samples: np.ndarray,
          old: bool = False) -> dict:
    """A hesitation counts as removed when the cleanup ("remove the pauses and filler
    words", natural pacing) cuts at least 70% of it, and completely removed when no more
    than 40 ms of it is left. Speech counts as damaged when the
    cleanup cuts 60 ms or a quarter of a word's voiced audio, whichever is more."""
    found = [[w["start"], w["end"]] for w in words if is_filler(w["text"])]
    cuts = old_cuts(words, samples) if old else \
        [[a, b] for a, b, _ in pacing.plan_cuts(fillers.frame_rms(samples), words, samples.size / SR)]
    covered = [sum(overlap(t, c) for c in cuts) for t in truth]
    hit = [cov >= 0.7 * (t[1] - t[0]) for cov, t in zip(covered, truth)]
    left = [round(max(0.0, (t[1] - t[0]) - cov), 3) for cov, t in zip(covered, truth)]
    true_found = [f for f in found if any(overlap(f, t) >= 0.3 * (f[1] - f[0]) for t in truth)]
    damaged = []
    if speech is not None:  # voiced parts of the clean take's words, in this take's time
        for parts in speech:
            total = sum(p[1] - p[0] for p in parts)
            cut = sum(overlap(p, c) for p in parts for c in cuts)
            if cut >= max(0.06, 0.25 * total):
                damaged.append(parts)
    return {"truth": len(truth), "hit": sum(hit), "complete": sum(1 for x in left if x <= 0.04), "left": left,
            "found": len(found), "true_found": len(true_found),
            "missed": [t for t, h in zip(truth, hit) if not h],
            "false": [f for f in found if f not in true_found], "damaged": len(damaged)}


def quietest(samples: np.ndarray, a: float, b: float) -> float:
    i, j = int(a * SR), max(int(b * SR), int(a * SR) + 160)
    seg = samples[i:j]
    if seg.size < 320:
        return a
    n = seg.size // 160
    rms = np.sqrt(np.mean(np.square(seg[: n * 160].reshape(n, 160)), axis=1))
    return a + float(np.argmin(rms)) * 0.01 + 0.005


def speech_level(x: np.ndarray) -> float:
    rms = fillers.frame_rms(x)
    voiced = rms[rms > fillers.voice_threshold(rms)]
    return float(np.median(voiced)) if voiced.size else 1.0


def build(voice: np.ndarray, words: list[dict], clips: list[np.ndarray], variant: int, room: np.ndarray):
    """Splice one hesitation per clip into the take; returns (samples, truth spans, speech spans).

    Each clip arrives already scaled to sit at the same level against this voice as it
    sat against its own speaker's words.
    """
    rng = np.random.default_rng(variant)
    inner = [k for k in range(1, len(words) - 2)]
    picks: list[int] = []
    for k in rng.permutation(inner):
        t = words[k]["end"]
        if all(abs(t - words[p]["end"]) > 3.0 for p in picks):
            picks.append(int(k))
        if len(picks) == len(clips):
            break
    picks.sort()
    pieces, truth, shift, last = [], [], [], 0
    added = 0.0
    kinds = []
    fade = np.linspace(0, 1, int(0.02 * SR), dtype=np.float32)
    for n, k in enumerate(picks):
        t = quietest(voice, words[k]["end"] - 0.04, max(words[k]["end"] + 0.04, words[k + 1]["start"] + 0.02))
        cut = int(t * SR)
        pieces.append(voice[last:cut])
        clip = clips[(n + variant) % len(clips)].copy()
        clip[: fade.size] *= fade
        clip[-fade.size:] *= fade[::-1]
        pre, post = PATTERNS[(n + variant) % len(PATTERNS)]
        pre_s = np.resize(room, int(pre * SR))
        post_s = np.resize(room, int(post * SR))
        start = t + added + pre
        truth.append([round(start, 3), round(start + clip.size / SR, 3)])
        kinds.append("glued" if pre == 0 and post == 0 else "pause")
        pieces += [pre_s, clip, post_s]
        ins = (pre_s.size + clip.size + post_s.size) / SR
        shift.append((t, ins))
        added += ins
        last = cut
    pieces.append(voice[last:])
    out = np.concatenate(pieces).astype(np.float32)

    def moved(x: float) -> float:
        return x + sum(d for t, d in shift if t <= x)

    # Speech we must not cut: the voiced audio inside each word of the clean take, in the
    # new take's time. A word that straddles an insertion point is split around it.
    rms = fillers.frame_rms(voice)
    thr = fillers.voice_threshold(rms)
    speech = []
    for w in words:
        if is_filler(w["text"]):
            continue
        a0, b0 = int(w["start"] * 100), int(w["end"] * 100)
        pieces_w: list[list[float]] = []  # the word's voiced frames (a pause inside its span isn't speech)
        for i in range(a0, min(b0, rms.size)):
            if rms[i] > thr:
                if pieces_w and abs(pieces_w[-1][1] - i / 100) < 1e-9:
                    pieces_w[-1][1] = (i + 1) / 100
                else:
                    pieces_w.append([i / 100, (i + 1) / 100])
        if not pieces_w:
            continue
        for t, _ in shift:
            pieces_w = [q for p in pieces_w for q in ([[p[0], t], [t, p[1]]] if p[0] < t < p[1] else [p])]
        speech.append([[moved(a), moved(b - 1e-6)] for a, b in pieces_w])
    return out, truth, speech, kinds


def run(samples: np.ndarray) -> tuple[list[dict], list[dict], dict, float, float]:
    t0 = time.time()
    first, _ = transcribe.transcribe_samples(samples, recover=False)
    t1 = time.time()
    after, report = fillers.recover(samples, first, transcribe.decode_snippet, decode_words=transcribe.decode_words)
    return first, after, report, t1 - t0, time.time() - t1


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("manifest")
    ap.add_argument("--out")
    ap.add_argument("--variants", type=int, default=5)
    args = ap.parse_args()
    base = Path(args.manifest).resolve().parent
    m = json.loads(Path(args.manifest).read_text())
    load = lambda p: transcribe.pcm16k(base / p)
    rows = []
    for item in m.get("real", []):
        x = load(item["audio"])
        first, after, rep, t_asr, t_rec = run(x)
        truth = item["fillers"]
        rows.append({"take": Path(item["audio"]).name, "kind": "real", "seconds": round(x.size / SR, 1),
                     "asr_s": round(t_asr, 2), "recover_s": round(t_rec, 2), "decodes": rep.get("decodes", 0),
                     "before": score(first, truth, None, x, old=True), "after": score(after, truth, None, x),
                     "kinds": ["real"] * len(truth)})
    clips = []  # (clip, level of the clip relative to its own speaker's speech)
    for c in m.get("filler_clips", []):
        x = load(c["audio"])
        a, b = c["span"]
        clip = x[int(a * SR): int(b * SR)]
        clips.append((clip, float(np.sqrt(np.mean(clip ** 2))) / speech_level(x)))
    for v in m.get("voices", []):
        voice = load(v)
        words, _ = transcribe.transcribe_samples(voice, recover=False)
        n = voice.size // 160
        rms = np.sqrt(np.mean(np.square(voice[: n * 160].reshape(n, 160)), axis=1))
        q = int(np.argmin(np.convolve(rms, np.ones(30), "valid")))
        room = voice[q * 160: (q + 30) * 160] if rms.size > 30 else np.zeros(4800, np.float32)
        level = speech_level(voice)
        scaled = [clip * (rel * level / max(1e-6, float(np.sqrt(np.mean(clip ** 2))))) for clip, rel in clips]
        for variant in range(args.variants):
            x, truth, speech, kinds = build(voice, words, scaled, variant, room)
            first, after, rep, t_asr, t_rec = run(x)
            rows.append({"take": f"{Path(v).name}#{variant}", "kind": "spliced", "seconds": round(x.size / SR, 1),
                         "words_before": first, "words_after": after, "speech": speech,
                         "asr_s": round(t_asr, 2), "recover_s": round(t_rec, 2), "decodes": rep.get("decodes", 0),
                         "before": score(first, truth, speech, x, old=True), "after": score(after, truth, speech, x),
                         "kinds": kinds, "truth": truth})
            print(json.dumps({k: rows[-1][k] for k in ("take", "asr_s", "recover_s")}),
                  {s: (rows[-1][s]["hit"], rows[-1][s]["truth"], rows[-1][s]["found"], rows[-1][s]["damaged"])
                   for s in ("before", "after")}, flush=True)
    summary = {}
    for stage in ("before", "after"):
        tot = lambda key: sum(r[stage][key] for r in rows)
        glued_truth = sum(r["kinds"].count("glued") for r in rows)
        glued_hit = sum(1 for r in rows for t, k in zip(r.get("truth", []), r["kinds"])
                        if k == "glued" and t not in r[stage]["missed"])
        summary[stage] = {
            "recall": round(tot("hit") / max(1, tot("truth")), 3),
            "precision": round(tot("true_found") / max(1, tot("found")), 3),
            "hesitations": tot("truth"), "detected": tot("hit"), "false_fillers": tot("found") - tot("true_found"),
            "speech_words_cut": tot("damaged"), "glued_recall": f"{glued_hit}/{glued_truth}",
            # "removed" means at least 70% cut; "completely" means at most 40 ms of it left
            "completely_removed": round(tot("complete") / max(1, tot("truth")), 3),
            "median_left_ms": int(1000 * float(np.median([x for r in rows for x in r[stage]["left"]] or [0]))),
            "worst_left_ms": int(1000 * max([x for r in rows for x in r[stage]["left"]] or [0])),
        }
    audio_s = sum(r["seconds"] for r in rows)
    summary["timing"] = {"audio_s": round(audio_s, 1), "asr_s": round(sum(r["asr_s"] for r in rows), 1),
                         "recover_s": round(sum(r["recover_s"] for r in rows), 1)}
    print(json.dumps(summary, indent=1))
    if args.out:
        Path(args.out).write_text(json.dumps({"summary": summary, "rows": rows}, indent=1))


if __name__ == "__main__":
    main()
