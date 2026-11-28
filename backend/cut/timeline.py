"""Pure timeline math.

The edit list is stored in *source* time (seconds into the raw upload). The
plan is the derived *output* timeline: the ordered list of source pieces that
survive the edits, each with its playback rate and zoom. Both the browser
preview and the ffmpeg export are driven by the same plan, so what you see is
what you export.
"""

from __future__ import annotations

import bisect
import re
from typing import Iterable

EPS = 1e-3
MIN_PIECE = 1 / 30  # drop pieces shorter than one frame
SENTENCE_GAP = 0.7
FILLERS = {"um", "uh", "uhm", "umm", "erm", "er", "ah", "uhh", "hmm", "mm", "mhm"}

Range = list[float]  # [start, end]


# --------------------------------------------------------------------------- ranges

def merge_ranges(ranges: Iterable[Iterable[float]]) -> list[Range]:
    cleaned = sorted([float(a), float(b)] for a, b in ranges if float(b) - float(a) > EPS)
    out: list[Range] = []
    for a, b in cleaned:
        if out and a <= out[-1][1] + EPS:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def subtract_ranges(keep: list[Range], remove: list[Range]) -> list[Range]:
    result: list[Range] = []
    remove = merge_ranges(remove)
    for a, b in keep:
        cur = a
        for ra, rb in remove:
            if rb <= cur or ra >= b:
                continue
            if ra > cur:
                result.append([cur, ra])
            cur = max(cur, rb)
        if b - cur > EPS:
            result.append([cur, b])
    return result


def intersect_ranges(a_ranges: list[Range], b_ranges: list[Range]) -> list[Range]:
    out: list[Range] = []
    for a, b in a_ranges:
        for c, d in b_ranges:
            lo, hi = max(a, c), min(b, d)
            if hi - lo > EPS:
                out.append([lo, hi])
    return merge_ranges(out)


def clamp(t: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, t))


# --------------------------------------------------------------------------- transcript helpers

def norm_word(text: str) -> str:
    return re.sub(r"[^a-z0-9']", "", text.lower())


def is_filler(text: str) -> bool:
    return norm_word(text) in FILLERS


def refine_words(words: list[dict], silences: list[Range]) -> list[dict]:
    """Repair common ASR timing glitches using the audio itself.

    - A near-zero-length word right after a stretched one (Whisper often does
      this at the end of a phrase) gets a share of the neighbour's span.
    - Words never extend into detected silence: ends are pulled back to where
      the silence starts and starts pushed to where it ends.
    """
    out = [dict(w) for w in words]
    for i in range(1, len(out)):
        w, prev = out[i], out[i - 1]
        if w["end"] - w["start"] < 0.08 and prev["end"] - prev["start"] > 0.4:
            a, b = prev["start"], w["end"]
            lp, lw = len(norm_word(prev["text"])) or 1, len(norm_word(w["text"])) or 1
            mid = a + (b - a) * lp / (lp + lw)
            prev["end"], w["start"] = round(mid, 3), round(mid, 3)
    for w in out:
        for a, b in silences:
            if w["start"] < a < w["end"] and (a - w["start"]) >= 0.5 * (w["end"] - w["start"]):
                w["end"] = round(max(w["start"] + 0.05, a), 3)
            elif w["start"] < b < w["end"] and (w["end"] - b) >= 0.5 * (w["end"] - w["start"]):
                w["start"] = round(min(w["end"] - 0.05, b), 3)
    return out


def sentences(words: list[dict]) -> list[dict]:
    """Group words into sentences on terminal punctuation or long pauses."""
    out: list[dict] = []
    start_idx = 0
    for i, w in enumerate(words):
        last = i == len(words) - 1
        ends = bool(re.search(r"[.!?]$", w["text"].strip()))
        gap = (words[i + 1]["start"] - w["end"]) if not last else 0
        if last or ends or gap > SENTENCE_GAP:
            chunk = words[start_idx:i + 1]
            out.append({
                "index": len(out),
                "i0": start_idx,
                "i1": i,
                "start": chunk[0]["start"],
                "end": chunk[-1]["end"],
                "text": " ".join(x["text"].strip() for x in chunk).strip(),
            })
            start_idx = i + 1
    return out


def sentence_at(words: list[dict], t: float) -> dict | None:
    """The sentence containing t, else the nearest one within 1.5 s. Ties go to the later sentence."""
    def distance(s: dict) -> float:
        return max(s["start"] - t, t - s["end"], 0.0)

    best = min(sentences(words), key=lambda s: (distance(s), -s["start"]), default=None)
    return best if best and distance(best) < 1.5 else None


def word_at(words: list[dict], t: float) -> int | None:
    best, best_d = None, 1e9
    for i, w in enumerate(words):
        if w["start"] <= t <= w["end"]:
            return i
        d = min(abs(t - w["start"]), abs(t - w["end"]))
        if d < best_d:
            best, best_d = i, d
    return best if best_d < 0.6 else None


def snap_time(t: float, words: list[dict], silences: list[Range], window: float) -> tuple[float, str]:
    """Snap a cut point to the nearest clean boundary (between words, or a pause edge)."""
    candidates: list[tuple[float, str]] = []
    for i, w in enumerate(words):
        if i == 0:
            candidates.append((w["start"], "word"))
        nxt = words[i + 1] if i + 1 < len(words) else None
        if nxt is None:
            candidates.append((w["end"], "word"))
        elif nxt["start"] - w["end"] > 0.02:
            candidates.append(((w["end"] + nxt["start"]) / 2, "gap"))
        else:
            candidates.append((w["end"], "word"))
    for a, b in silences:
        candidates.append((a, "pause"))
        candidates.append((b, "pause"))
    best, kind, best_d = t, "raw", window + EPS
    for c, k in candidates:
        d = abs(c - t)
        if d < best_d:
            best, kind, best_d = c, k, d
    return round(best, 3), kind


# --------------------------------------------------------------------------- the plan

def _latest(edits: list[dict], kind: str) -> list[dict]:
    return [e for e in edits if e.get("type") == kind]


def compute_plan(el: dict, words: list[dict] | None = None) -> dict:
    words = words or []
    duration = float(el["duration"])
    edits = el.get("edits", [])

    removed = merge_ranges(
        [[clamp(e["start"], 0, duration), clamp(e["end"], 0, duration)] for e in _latest(edits, "cut")]
    )
    keep = subtract_ranges([[0.0, duration]], removed)

    moves = _latest(edits, "move")
    if moves:
        mv = moves[-1]
        hook = [[clamp(mv["start"], 0, duration), clamp(mv["end"], 0, duration)]]
        front = intersect_ranges(keep, hook)
        rest = subtract_ranges(keep, hook)
        ordered = front + rest
    else:
        ordered = keep

    # Boundaries that subdivide pieces so each piece has one rate and one zoom.
    splits = sorted({round(e["at"], 3) for e in _latest(edits, "split") if 0 < e["at"] < duration})
    bounds = set(splits)
    for e in _latest(edits, "slowmo"):
        bounds.update([e["start"], e["end"]])
    for e in _latest(edits, "zoom"):
        bounds.update([e["at"], e["at"] + e["duration"]])
    bounds_sorted = sorted(bounds)

    def clip_index(t: float) -> int:
        return bisect.bisect_right(splits, t + EPS)

    pieces: list[dict] = []
    out_t = 0.0
    for a, b in ordered:
        cuts = [a] + [x for x in bounds_sorted if a + EPS < x < b - EPS] + [b]
        for s, e in zip(cuts, cuts[1:]):
            if e - s < MIN_PIECE:
                continue
            mid = (s + e) / 2
            rate = 1.0
            for sm in _latest(edits, "slowmo"):
                if sm["start"] - EPS <= mid <= sm["end"] + EPS:
                    rate = float(sm["rate"])
            zoom = 1.0
            for z in _latest(edits, "zoom"):
                if z["at"] - EPS <= mid <= z["at"] + z["duration"] + EPS:
                    zoom = float(z["scale"])
            length = (e - s) / rate
            pieces.append({
                "index": len(pieces),
                "src_start": round(s, 3),
                "src_end": round(e, 3),
                "rate": rate,
                "zoom": zoom,
                "out_start": round(out_t, 3),
                "out_end": round(out_t + length, 3),
                "clip": clip_index(mid),
            })
            out_t += length

    plan = {
        "pieces": pieces,
        "out_duration": round(out_t, 3),
        "removed": removed,
        "splits": splits,
        "aspect": el.get("aspect", "source"),
    }
    plan["captions"] = caption_events(el, words, plan)
    return plan


def src_to_out(plan: dict, t: float) -> float | None:
    for p in plan["pieces"]:
        if p["src_start"] - EPS <= t < p["src_end"] - EPS or abs(t - p["src_end"]) < EPS:
            return round(p["out_start"] + (t - p["src_start"]) / p["rate"], 3)
    return None


def out_to_src(plan: dict, o: float) -> float | None:
    pieces = plan["pieces"]
    if not pieces:
        return None
    o = clamp(o, 0, plan["out_duration"])
    # Where two pieces meet, take the later one: that is the frame the player shows after seeking there.
    for p in pieces:
        if o < p["out_end"] - EPS:
            return round(p["src_start"] + max(0.0, o - p["out_start"]) * p["rate"], 3)
    return pieces[-1]["src_end"]


def map_src_range(plan: dict, a: float, b: float) -> list[Range]:
    """Output-time intervals covered by the source range [a, b], merged where contiguous."""
    spans: list[Range] = []
    for p in plan["pieces"]:
        lo, hi = max(a, p["src_start"]), min(b, p["src_end"])
        if hi - lo > EPS:
            spans.append([
                p["out_start"] + (lo - p["src_start"]) / p["rate"],
                p["out_start"] + (hi - p["src_start"]) / p["rate"],
            ])
    spans.sort()
    merged: list[Range] = []
    for s in spans:
        if merged and s[0] <= merged[-1][1] + 0.05:
            merged[-1][1] = max(merged[-1][1], s[1])
        else:
            merged.append(s)
    return [[round(x, 3), round(y, 3)] for x, y in merged]


# --------------------------------------------------------------------------- captions

def caption_events(el: dict, words: list[dict], plan: dict) -> list[dict]:
    style = el.get("captionStyle", {}) or {}
    color = style.get("color", "#FFFFFF")
    highlight = style.get("highlight", "#FFD400")
    events: list[dict] = []

    if style.get("auto") and words:
        punch = set(style.get("punchlines") or [])
        timed = []
        for i, w in enumerate(words):
            spans = map_src_range(plan, w["start"], w["end"])
            if spans:
                timed.append((spans[0][0], spans[0][1], i))
        timed.sort()
        chunk: list[tuple[float, float, int]] = []
        chunks: list[list[tuple[float, float, int]]] = []
        for item in timed:
            if chunk:
                prev = chunk[-1]
                prev_text = words[prev[2]]["text"].strip()
                if len(chunk) >= 3 or item[0] - prev[1] > 0.6 or re.search(r"[.!?,]$", prev_text):
                    chunks.append(chunk)
                    chunk = []
            chunk.append(item)
        if chunk:
            chunks.append(chunk)
        for ch in chunks:
            for j, (ws, we, wi) in enumerate(ch):
                end = ch[j + 1][0] if j + 1 < len(ch) else we + 0.15
                parts = []
                for (_, _, k) in ch:
                    hl = (k in punch) if punch else (k == wi)
                    parts.append({"text": re.sub(r"[.,!?]+$", "", words[k]["text"].strip()), "hl": hl})
                events.append({
                    "id": f"auto-{wi}",
                    "kind": "auto",
                    "word": wi,
                    "out_start": round(ws, 3),
                    "out_end": round(max(end, ws + 0.08), 3),
                    "parts": parts,
                    "color": color,
                    "highlight": highlight,
                    "size": 1.0,
                    "preset": style.get("preset", "pop"),
                })

    for e in _latest(el.get("edits", []), "caption"):
        for a, b in map_src_range(plan, e["start"], e["end"]):
            events.append({
                "id": e["id"],
                "kind": "manual",
                "out_start": a,
                "out_end": b,
                "parts": [{"text": e["text"], "hl": True}],
                "color": e.get("color") or color,
                "highlight": e.get("color") or highlight,
                "size": float(e.get("size", 1.3)),
                "preset": e.get("style", "pop"),
            })
    events.sort(key=lambda ev: (ev["out_start"], ev["kind"] != "manual"))
    return events
