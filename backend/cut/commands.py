"""Every voice command, as a pure-ish function over the current project.

Each command returns a dict:
  result   data the VoiceOS model narrates from
  card     1-3 VoiceOS glance blocks (what the user sees in the notch)
  message  one-line toast for the web app
  seek     optional source time for the web player to jump to
"""

from __future__ import annotations

import base64
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable

from . import config, llm, render, style
from .media import thumbnail_jpeg
from .timeline import (compute_plan, is_filler, merge_ranges, out_to_src, sentence_at, sentences, snap_time,
                       word_at)


class CommandError(ValueError):
    """An actionable failure; the message is what the user hears."""


# --------------------------------------------------------------------------- live state from the web app

@dataclass
class Live:
    playhead: dict | None = None   # {src, out, playing, received (monotonic)}
    hover: dict | None = None      # mouse: {target: {...}, received}
    focus: dict | None = None      # voice: {target: {...}, project, received}
    clients: int = 0

    HOVER_TTL = 30.0
    FOCUS_TTL = 300.0

    def set_focus(self, project_id: str, target: dict) -> None:
        self.focus = {"target": target, "project": project_id, "received": time.monotonic()}

    def focus_target(self, project_id: str) -> dict | None:
        f = self.focus
        if not f or f["project"] != project_id or time.monotonic() - f["received"] > self.FOCUS_TTL:
            return None
        return f["target"]

    def pointer_target(self, project_id: str) -> dict | None:
        """What "this" means: whichever of the mouse and the voice focus pointed last.

        Moving the mouse off the transcript doesn't clear a voice focus.
        """
        hover = self.hover
        if hover and (not hover.get("target") or time.monotonic() - hover["received"] > self.HOVER_TTL):
            hover = None
        spoken = self.focus_target(project_id)
        if spoken and (not hover or self.focus["received"] >= hover["received"]):
            return spoken
        return hover["target"] if hover else None


live = Live()


@dataclass
class Ctx:
    source: str = "tool"                  # tool | hook | web
    latency_ms: int | None = None         # override (hook path knows the audio duration)
    extras: dict = field(default_factory=dict)


# --------------------------------------------------------------------------- helpers

def fmt(t: float) -> str:
    t = max(0.0, t)
    m, s = divmod(t, 60)
    return f"{int(m)}:{s:04.1f}"


def header(trailing: str, title: str = "Cut!", icon: str = "bolt") -> dict:
    return {"type": "header", "title": title, "icon": icon, "trailing": trailing[:40]}


def kv(*pairs: tuple[str, str]) -> dict:
    return {"type": "keyValue", "pairs": [[k[:32], str(v)[:64]] for k, v in pairs][:5]}


def _eid() -> str:
    return uuid.uuid4().hex[:8]


def _require(project):
    if project is not None and not project.editlist and project.meta.get("status") != "error":
        raise CommandError("Still loading that video. Give it a few seconds.")
    if project is None or not project.editlist:
        raise CommandError("No clip loaded. Say “show my videos”, or drop one into the Cut! web app.")
    return project


def _plan(project) -> dict:
    return compute_plan(project.editlist, project.words)


def _latency_s(ctx: Ctx) -> float:
    ms = ctx.latency_ms if ctx.latency_ms is not None else config.LATENCY_MS
    return max(0.0, ms / 1000.0)


def here_time(project, ctx: Ctx, snap: bool = True) -> tuple[float, dict]:
    """Where 'here' was when the user started speaking, in source seconds."""
    ph = live.playhead
    if not ph:
        raise CommandError("Open the Cut! editor in your browser and press play first.")
    plan = _plan(project)
    out_now = float(ph.get("out", 0.0))
    if ph.get("playing"):
        out_now += time.monotonic() - ph["received"]
        out_cmd = max(0.0, out_now - _latency_s(ctx))
    else:
        out_cmd = out_now  # paused: the frame on screen is "here"
    src = out_to_src(plan, out_cmd)
    if src is None:
        raise CommandError("Nothing left on the timeline at that point.")
    info = {"raw": round(src, 3), "playing": bool(ph.get("playing"))}
    if snap:
        snapped, kind = snap_time(src, project.words, project.silences, config.SNAP_WINDOW_S)
        info["snap"] = kind
        src = snapped
    return round(src, 3), info


def _clip_range(project, t: float) -> tuple[float, float]:
    el = project.editlist
    splits = sorted(e["at"] for e in el["edits"] if e["type"] == "split")
    lo, hi = 0.0, el["duration"]
    for s in splits:
        if s <= t:
            lo = s
        elif s > t:
            hi = s
            break
    return lo, hi


def _stats_block(project) -> dict:
    plan = _plan(project)
    el = project.editlist
    return {"type": "stats", "items": [
        {"label": "Length", "value": f"{fmt(el['duration'])}→{fmt(plan['out_duration'])}"[:20],
         "delta": f"-{fmt(el['duration'] - plan['out_duration'])}"[:12] if plan["out_duration"] < el["duration"] - 0.05 else None,
         "tone": "good" if plan["out_duration"] < el["duration"] - 0.05 else "neutral"},
        {"label": "Edits", "value": str(len(el["edits"]))},
        {"label": "Clips", "value": str(len({p["clip"] for p in plan["pieces"]}) or 1)},
    ]}


def _clean_stats(block: dict) -> dict:
    for item in block.get("items", []):
        if item.get("delta") is None:
            item.pop("delta", None)
    return block


def _summary(project) -> dict:
    plan = _plan(project)
    return {"duration_before": project.editlist["duration"], "duration_after": plan["out_duration"],
            "edit_count": len(project.editlist["edits"]), "can_undo": project.can_undo}


def _resolve_target_sentence(project, t: float | None) -> dict | None:
    words = project.words
    tgt = live.pointer_target(project.id)
    sents = sentences(words)
    if tgt and words:
        if tgt.get("kind") == "word" and isinstance(tgt.get("index"), int):
            for s in sents:
                if s["i0"] <= tgt["index"] <= s["i1"]:
                    return s
        if tgt.get("kind") == "sentence" and isinstance(tgt.get("index"), int) and tgt["index"] < len(sents):
            return sents[tgt["index"]]
    if t is not None and words:
        return sentence_at(words, t)
    return None


# --------------------------------------------------------------------------- "right here" commands

def cut_here(project, args, ctx):
    project = _require(project)
    t, info = here_time(project, ctx)
    el = project.editlist
    if t <= 0.05 or t >= el["duration"] - 0.05:
        raise CommandError("That's the very start or end of the clip; there's nothing to split.")
    if any(e["type"] == "split" and abs(e["at"] - t) < 0.15 for e in el["edits"]):
        raise CommandError(f"There's already a cut at {fmt(t)}.")
    project.mutate(f"Cut at {fmt(t)}", lambda d: d["edits"].append({"id": _eid(), "type": "split", "at": t}))
    plan = _plan(project)
    clips = len(plan["splits"]) + 1
    return {
        "result": {"cut_at": t, "clips": clips, "snapped_to": info.get("snap"), **_summary(project)},
        "card": [header("Cut"), kv(("At", fmt(t)), ("Snapped to", info.get("snap", "raw")), ("Clips", str(clips)))],
        "message": f"Cut at {fmt(t)}",
    }


def delete_here(project, args, ctx):
    project = _require(project)
    tgt = live.pointer_target(project.id)
    spoken_word = tgt is not None and tgt.get("kind") == "word" and tgt == live.focus_target(project.id)
    scope = args.get("scope") or ("word" if spoken_word else "sentence")
    t = None
    try:
        t, _ = here_time(project, ctx, snap=False)
    except CommandError:
        if not tgt:
            raise
    words = project.words
    start = end = None
    label = ""
    if tgt and tgt.get("kind") == "clip" and isinstance(tgt.get("index"), int):
        plan = _plan(project)
        piece = next((p for p in plan["pieces"] if p["clip"] == tgt["index"]), None)
        if piece:
            start, end = _clip_range(project, piece["src_start"] + 0.001)
            label = "clip"
    if start is None and scope == "word" and words:
        idx = tgt["index"] if tgt and tgt.get("kind") == "word" else (word_at(words, t) if t is not None else None)
        if idx is not None:
            w = words[idx]
            start, end, label = w["start"] - 0.02, w["end"] + 0.02, f"“{w['text'].strip()}”"
    if start is None and scope in ("sentence", "word"):
        s = _resolve_target_sentence(project, t)
        if s:
            start, end = s["start"] - 0.05, s["end"] + 0.05
            label = f"“{s['text'][:50]}”"
    if start is None and t is not None:
        lo, hi = _clip_range(project, t)
        if hi - lo < project.editlist["duration"] - 0.01:
            start, end, label = lo, hi, "this clip"
    if start is None:
        raise CommandError("I couldn't tell which part to delete. Say 'cut' at the start and end of it first.")
    start, end = max(0.0, start), min(project.editlist["duration"], end)
    if end - start > project.editlist["duration"] - 0.2:
        raise CommandError("That would delete the whole video. Cut it into pieces first, or point at a sentence.")
    project.mutate(f"Delete {label}", lambda d: d["edits"].append(
        {"id": _eid(), "type": "cut", "start": round(start, 3), "end": round(end, 3), "reason": "deleted"}))
    live.focus = None  # it's gone; a second "delete this" shouldn't hit it again
    return {
        "result": {"deleted": {"start": start, "end": end, "what": label}, **_summary(project)},
        "card": [header("Deleted"), kv(("Removed", label[:64] or "part"), ("Length", f"{end - start:.1f}s")),
                 _clean_stats(_stats_block(project))],
        "message": f"Deleted {label} ({end - start:.1f}s)",
    }


def zoom_here(project, args, ctx):
    project = _require(project)
    t, info = here_time(project, ctx)
    scale = float(args.get("scale") or 1.3)
    dur = float(args.get("duration") or 1.2)
    if not 1.05 <= scale <= 3.0:
        raise CommandError("Zoom scale must be between 1.05 and 3.")
    dur = max(0.3, min(dur, 10.0))
    project.mutate(f"Zoom at {fmt(t)}", lambda d: d["edits"].append(
        {"id": _eid(), "type": "zoom", "at": t, "duration": dur, "scale": scale}))
    return {
        "result": {"zoom_at": t, "scale": scale, "duration": dur, **_summary(project)},
        "card": [header("Zoom"), kv(("At", fmt(t)), ("Punch-in", f"{scale:.2f}×"), ("For", f"{dur:.1f}s"))],
        "message": f"Zoom {scale:.1f}× at {fmt(t)}",
    }


def slowmo_here(project, args, ctx):
    project = _require(project)
    t, _ = here_time(project, ctx)
    rate = float(args.get("rate") or 0.5)
    dur = float(args.get("duration") or 1.5)
    if not 0.25 <= rate <= 4:
        raise CommandError("Speed must be between 0.25× and 4×.")
    end = min(project.editlist["duration"], t + max(0.3, dur))
    project.mutate(f"Slow-mo at {fmt(t)}", lambda d: d["edits"].append(
        {"id": _eid(), "type": "slowmo", "start": t, "end": round(end, 3), "rate": rate}))
    return {
        "result": {"slowmo": {"start": t, "end": end, "rate": rate}, **_summary(project)},
        "card": [header("Slow-mo"), kv(("At", fmt(t)), ("Speed", f"{rate:g}×"), ("For", f"{end - t:.1f}s"))],
        "message": f"Slow-mo {rate:g}× at {fmt(t)}",
    }


def speed_clip(project, args, ctx):
    project = _require(project)
    rate = float(args.get("rate") or 1.5)
    if not 0.25 <= rate <= 4:
        raise CommandError("Speed must be between 0.25× and 4×.")
    tgt = live.pointer_target(project.id)
    lo = hi = None
    if tgt and tgt.get("kind") == "sentence" and tgt == live.focus_target(project.id):
        sents = sentences(project.words)
        if tgt["index"] < len(sents):
            lo, hi = sents[tgt["index"]]["start"], sents[tgt["index"]]["end"]
    if lo is None and tgt and tgt.get("kind") == "clip" and isinstance(tgt.get("index"), int):
        piece = next((p for p in _plan(project)["pieces"] if p["clip"] == tgt["index"]), None)
        if piece:
            lo, hi = _clip_range(project, piece["src_start"] + 0.001)
    if lo is None:
        t, _ = here_time(project, ctx, snap=False)
        lo, hi = _clip_range(project, t)
    project.mutate(f"Speed {rate:g}×", lambda d: d["edits"].append(
        {"id": _eid(), "type": "slowmo", "start": round(lo, 3), "end": round(hi, 3), "rate": rate}))
    return {
        "result": {"speed": {"start": lo, "end": hi, "rate": rate}, **_summary(project)},
        "card": [header("Speed"), kv(("Clip", f"{fmt(lo)}–{fmt(hi)}"), ("Speed", f"{rate:g}×")),
                 _clean_stats(_stats_block(project))],
        "message": f"Clip {fmt(lo)}–{fmt(hi)} at {rate:g}×",
    }


def caption_here(project, args, ctx):
    project = _require(project)
    text = (args.get("text") or "").strip()
    if not text:
        raise CommandError("What should the caption say?")
    t, _ = here_time(project, ctx)
    dur = float(args.get("duration") or 1.6)
    style_name = args.get("style") or "pop"
    color = "#FFD400" if "yellow" in style_name else None
    end = min(project.editlist["duration"], t + dur)
    edit = {"id": _eid(), "type": "caption", "start": t, "end": round(end, 3), "text": text[:80],
            "style": style_name, "size": 1.3}
    if color:
        edit["color"] = color
    project.mutate(f"Caption “{text[:20]}”", lambda d: d["edits"].append(edit))
    return {
        "result": {"caption": edit, **_summary(project)},
        "card": [header("Caption"), kv(("Text", text[:64]), ("At", fmt(t)), ("For", f"{dur:.1f}s"))],
        "message": f"Caption “{text}” at {fmt(t)}",
    }


def edit_caption(project, args, ctx):
    project = _require(project)
    edits = [e for e in project.editlist["edits"] if e["type"] == "caption"]
    tgt = live.pointer_target(project.id)
    target_id = tgt.get("id") if tgt and tgt.get("kind") == "caption" else None
    if target_id and target_id.startswith("auto-"):
        # Pointing at an auto caption: change the global caption style instead.
        return set_caption_style(project, {"color": args.get("color"), "preset": None, "keep_auto": True}, ctx)
    edit = next((e for e in edits if e["id"] == target_id), None) or (edits[-1] if edits else None)
    if not edit:
        raise CommandError("There's no caption to change yet. Say “caption … here” first.")
    size_cmd = (args.get("size") or "").lower()
    color = args.get("color")
    new_text = args.get("text")

    def apply(d):
        for e in d["edits"]:
            if e["id"] == edit["id"]:
                if size_cmd in ("bigger", "larger"):
                    e["size"] = min(2.5, float(e.get("size", 1.3)) * 1.25)
                elif size_cmd == "smaller":
                    e["size"] = max(0.6, float(e.get("size", 1.3)) / 1.25)
                if color:
                    e["color"] = style.color_hex(color)
                if new_text:
                    e["text"] = new_text[:80]
    project.mutate("Edit caption", apply)
    changed = next(e for e in project.editlist["edits"] if e["id"] == edit["id"])
    return {
        "result": {"caption": changed},
        "card": [header("Caption"), kv(("Text", changed["text"][:64]), ("Size", f"{changed.get('size', 1.3):.2f}×"),
                                       ("Color", changed.get("color", "default")))],
        "message": f"Caption updated: “{changed['text']}”",
    }


def mark_here(project, args, ctx):
    project = _require(project)
    t, _ = here_time(project, ctx, snap=False)
    label = (args.get("label") or "Marker").strip()[:40]
    project.mutate(f"Mark {fmt(t)}", lambda d: d["markers"].append({"id": _eid(), "at": t, "label": label}))
    return {
        "result": {"marker": {"at": t, "label": label}, "markers": len(project.editlist["markers"])},
        "card": [header("Marked", icon="star"), kv(("At", fmt(t)), ("Label", label))],
        "message": f"Marked {fmt(t)} — {label}",
    }


def nudge_last(project, args, ctx):
    """'Earlier' / 'later': fix a cut that landed a beat off."""
    project = _require(project)
    direction = (args.get("direction") or "earlier").lower()
    amount = float(args.get("seconds") or 0.3)
    delta = -amount if direction.startswith("e") else amount
    timed = [e for e in project.editlist["edits"] if e["type"] in ("split", "zoom", "slowmo", "caption")]
    if not timed:
        raise CommandError("There's no recent cut, zoom or caption to move.")
    last = timed[-1]
    dur = project.editlist["duration"]

    def apply(d):
        for e in d["edits"]:
            if e["id"] == last["id"]:
                for key in ("at", "start", "end"):
                    if key in e:
                        e[key] = round(min(dur, max(0.0, e[key] + delta)), 3)
    project.mutate(f"Nudge {direction}", apply)
    moved = next(e for e in project.editlist["edits"] if e["id"] == last["id"])
    where = moved.get("at", moved.get("start"))
    return {
        "result": {"moved": moved["type"], "to": where, "by": delta},
        "card": [header("Nudged"), kv(("Edit", moved["type"]), ("Now at", fmt(where)), ("Moved", f"{delta:+.1f}s"))],
        "message": f"Moved {moved['type']} {delta:+.1f}s to {fmt(where)}",
    }


# --------------------------------------------------------------------------- whole-video commands

def remove_fillers(project, args, ctx):
    project = _require(project)
    include_silence = args.get("include_silence", True) is not False
    min_silence = float(args.get("min_silence") or 0.6)
    words = project.words
    filler_ranges = [[w["start"] - 0.03, w["end"] + 0.03] for w in words if is_filler(w["text"])]
    silence_ranges = []
    if include_silence:
        pad = 0.15
        for a, b in project.silences:
            if b - a >= min_silence:
                silence_ranges.append([a + pad, b - pad])
        # Gaps between transcript words also count as dead air.
        for w, nxt in zip(words, words[1:]):
            if nxt["start"] - w["end"] >= min_silence:
                silence_ranges.append([w["end"] + pad, nxt["start"] - pad])
    silence_ranges = merge_ranges(silence_ranges)
    if not filler_ranges and not silence_ranges:
        raise CommandError("No filler words or dead air found. The clip is already tight.")
    before = _plan(project)["out_duration"]
    dur = project.editlist["duration"]

    def apply(d):
        d["edits"] = [e for e in d["edits"] if not (e["type"] == "cut" and e.get("reason") in ("filler", "dead air"))]
        for a, b in filler_ranges:
            d["edits"].append({"id": _eid(), "type": "cut", "start": round(max(0, a), 3),
                               "end": round(min(dur, b), 3), "reason": "filler"})
        for a, b in silence_ranges:
            d["edits"].append({"id": _eid(), "type": "cut", "start": round(max(0, a), 3),
                               "end": round(min(dur, b), 3), "reason": "dead air"})
    project.mutate("Remove fillers & dead air", apply)
    after = _plan(project)["out_duration"]
    saved = before - after
    return {
        "result": {"fillers_removed": len(filler_ranges), "pauses_removed": len(silence_ranges),
                   "seconds_saved": round(saved, 2), "duration_before": before, "duration_after": after},
        "card": [header("Cleaned up", icon="sparkle"), {"type": "stats", "items": [
            {"label": "Length", "value": f"{fmt(before)}→{fmt(after)}"[:20], "tone": "good"},
            {"label": "Fillers cut", "value": str(len(filler_ranges))},
            {"label": "Pauses cut", "value": str(len(silence_ranges))},
        ]}],
        "message": f"{fmt(before)} → {fmt(after)} · {len(filler_ranges)} fillers · {len(silence_ranges)} pauses",
    }


def find(project, args, ctx):
    project = _require(project)
    query = (args.get("query") or "").strip()
    if not query:
        raise CommandError("What should I look for?")
    sents = sentences(project.words)
    if not sents:
        raise CommandError("Search needs a transcript, and this clip hasn't been transcribed.")
    idx, method = llm.find_sentence(query, sents)
    if idx is None:
        raise CommandError(f"I couldn't find anything about “{query}”.")
    s = sents[idx]
    return {
        "result": {"found": s["text"], "time": s["start"], "sentence": idx, "method": method},
        "card": [header("Found", icon="pin"), kv(("At", fmt(s["start"])), ("Says", s["text"][:64]))],
        "message": f"Found at {fmt(s['start'])}: “{s['text'][:60]}”",
        "seek": s["start"],
    }


def make_hook(project, args, ctx):
    project = _require(project)
    query = (args.get("query") or "").strip()
    s = None
    method = "pointer"
    if query:
        sents = sentences(project.words)
        idx, method = llm.find_sentence(query, sents) if sents else (None, "none")
        s = sents[idx] if idx is not None else None
    if s is None:
        t = None
        try:
            t, _ = here_time(project, ctx, snap=False)
        except CommandError:
            pass
        s = _resolve_target_sentence(project, t)
        method = "pointer" if live.pointer_target(project.id) else "playhead"
    if s is None:
        raise CommandError("Point at a sentence in the transcript, or tell me what the hook is about.")
    start, end = round(max(0, s["start"] - 0.05), 3), round(min(project.editlist["duration"], s["end"] + 0.1), 3)

    def apply(d):
        d["edits"] = [e for e in d["edits"] if e["type"] != "move"]
        d["edits"].append({"id": _eid(), "type": "move", "start": start, "end": end, "to": 0, "reason": "hook"})
    project.mutate("Make hook", apply)
    live.focus = None
    return {
        "result": {"hook": s["text"], "start": start, "end": end, "method": method},
        "card": [header("Hook", icon="sparkle"), kv(("Opens with", s["text"][:64]), ("Length", f"{end - start:.1f}s"))],
        "message": f"New hook: “{s['text'][:60]}”",
        "seek_out": 0.0,
    }


def set_caption_style(project, args, ctx):
    project = _require(project)
    preset = args.get("preset")
    color = args.get("color")
    highlight = args.get("highlight")
    punch = bool(args.get("punchlines"))
    auto = args.get("auto", True) is not False
    if not project.words and auto and not args.get("keep_auto"):
        raise CommandError("Word captions need a transcript, and this clip hasn't been transcribed.")
    picks, method = ([], "none")
    if punch:
        picks, method = llm.punchline_words(project.words, sentences(project.words))

    def apply(d):
        cs = d.setdefault("captionStyle", {})
        if preset:
            cs["preset"] = preset
        if color:
            cs["color"] = style.color_hex(color)
        if highlight:
            cs["highlight"] = style.color_hex(highlight)
        if not args.get("keep_auto"):
            cs["auto"] = auto
        if punch:
            cs["punchlines"] = picks
        elif args.get("punchlines") is False:
            cs["punchlines"] = []
    project.mutate("Caption style", apply)
    cs = project.editlist["captionStyle"]
    return {
        "result": {"captionStyle": cs, "punchline_words": [project.words[i]["text"] for i in cs.get("punchlines", [])][:20],
                   "method": method},
        "card": [header("Captions"), kv(("Style", cs.get("preset", "pop")), ("Text", cs.get("color", "#FFFFFF")),
                                        ("Highlight", cs.get("highlight", "#FFD400")),
                                        ("Punchlines", str(len(cs.get("punchlines", [])))))],
        "message": "Captions: " + ("word-by-word" if cs.get("auto") else "manual only")
                   + (f", {len(cs.get('punchlines', []))} punchlines highlighted" if cs.get("punchlines") else ""),
    }


def reframe(project, args, ctx):
    project = _require(project)
    aspect = args.get("aspect") or "9:16"
    if aspect not in ("9:16", "1:1", "16:9", "source"):
        raise CommandError("Aspect must be 9:16, 1:1 or 16:9.")
    project.mutate(f"Reframe {aspect}", lambda d: d.__setitem__("aspect", aspect))
    label = {"9:16": "Vertical", "1:1": "Square", "16:9": "Landscape", "source": "Original"}[aspect]
    return {
        "result": {"aspect": aspect},
        "card": [header("Reframed"), kv(("Aspect", f"{label} {aspect}"))],
        "message": f"Reframed to {label} ({aspect})",
    }


def undo(project, args, ctx):
    project = _require(project)
    label = project.undo()
    if label is None:
        raise CommandError("Nothing to undo.")
    return {"result": {"undid": label, **_summary(project)},
            "card": [header("Undo"), kv(("Undid", label)), _clean_stats(_stats_block(project))],
            "message": f"Undid: {label}"}


def redo(project, args, ctx):
    project = _require(project)
    label = project.redo()
    if label is None:
        raise CommandError("Nothing to redo.")
    return {"result": {"redid": label, **_summary(project)},
            "card": [header("Redo"), kv(("Redid", label)), _clean_stats(_stats_block(project))],
            "message": f"Redid: {label}"}


def status(project, args, ctx):
    project = _require(project)
    plan = _plan(project)
    el = project.editlist
    t = None
    if live.playhead:
        t = out_to_src(plan, float(live.playhead.get("out", 0)))
    blocks = [header("Status"), _clean_stats(_stats_block(project))]
    try:
        grab = min(max(0.0, t or 0.0), max(0.0, el["duration"] - 0.15))
        jpg = thumbnail_jpeg(project.media_path, grab, width=200)
        if len(jpg) < 60000:
            uri = "data:image/jpeg;base64," + base64.b64encode(jpg).decode()
            blocks.append({"type": "widget", "height": 132, "label": "Current frame", "html": (
                "<!doctype html><html><body style=\"margin:0;font:13px -apple-system,sans-serif;color:#fff;"
                "background:transparent;display:flex;gap:12px;align-items:center\">"
                f"<img src=\"{uri}\" style=\"height:120px;border-radius:10px\">"
                f"<div><b>Playhead</b><br>{fmt(t or 0)}<br><span style=\"opacity:.7\">"
                f"{fmt(plan['out_duration'])} final</span></div></body></html>")})
    except Exception:
        pass
    return {
        "result": {**_summary(project), "aspect": el.get("aspect"), "transcript": project.transcript.get("status"),
                   "markers": el.get("markers", []), "exports": [e["name"] for e in project.exports()[:5]]},
        "card": blocks[:3],
        "message": f"{fmt(el['duration'])} → {fmt(plan['out_duration'])}, {len(el['edits'])} edits",
    }


def save_style_cmd(project, args, ctx):
    project = _require(project)
    name = (args.get("name") or "usual").strip().lower()
    saved = style.save_style(name, project.editlist)
    return {"result": {"saved": name, "style": saved},
            "card": [header("Style saved", icon="star"), kv(*[(k, v) for k, v in style.describe(saved)][:5])],
            "message": f"Saved your style as “{name}”"}


def apply_style_cmd(project, args, ctx):
    project = _require(project)
    name = (args.get("name") or "usual").strip().lower()
    st = style.get_style(name)
    if st is None:
        raise CommandError(f"No saved style called “{name}”. Edit a clip the way you like, then say “save my style”.")
    steps = []
    if st.get("remove_fillers"):
        try:
            remove_fillers(project, {"include_silence": st.get("include_silence", True)}, ctx)
            steps.append("removed dead air")
        except CommandError:
            pass
    cs = st.get("captionStyle") or {}
    if cs.get("auto") and project.words:
        set_caption_style(project, {"preset": cs.get("preset"), "color": cs.get("color"),
                                    "highlight": cs.get("highlight"), "punchlines": bool(cs.get("punchlines_on")),
                                    "auto": True}, ctx)
        steps.append("captions")
    if st.get("aspect") and st["aspect"] != "source":
        reframe(project, {"aspect": st["aspect"]}, ctx)
        steps.append(f"reframed {st['aspect']}")
    if not steps:
        raise CommandError(f"Style “{name}” had nothing to apply to this clip.")
    return {"result": {"applied": name, "steps": steps, **_summary(project)},
            "card": [header(f"Applied “{name}”", icon="sparkle"), kv(("Steps", ", ".join(steps))),
                     _clean_stats(_stats_block(project))],
            "message": f"Applied “{name}”: " + ", ".join(steps)}


def playback(project, args, ctx):
    """Play / pause / restart / skip, so the whole session stays hands-free."""
    project = _require(project)
    action = (args.get("action") or "play").lower()
    if action not in ("play", "pause", "restart", "back", "forward"):
        raise CommandError("Say play, pause, restart, go back, or skip ahead.")
    seconds = float(args.get("seconds") or 5)
    if not live.clients:
        raise CommandError("Open the Cut! editor in your browser first.")
    words = {"play": "Playing", "pause": "Paused", "restart": "From the top",
             "back": f"Back {seconds:g}s", "forward": f"Ahead {seconds:g}s"}
    return {"result": {"action": action, "seconds": seconds},
            "card": [header(words[action], icon="music")],
            "message": words[action], "control": {"action": action, "seconds": seconds}}


def export_cmd(project, args, ctx):
    project = _require(project)
    platform = (args.get("platform") or "tiktok").lower()
    info = render.export(project, platform)
    size_mb = info["bytes"] / 1e6
    return {
        "result": info,
        "card": [header("Exported", icon="check"), kv(
            ("Platform", info["label"]), ("Length", fmt(info["duration"])),
            ("Size", f"{info['width']}×{info['height']} · {size_mb:.1f} MB"),
            ("File", info["name"]))],
        "message": f"Exported for {info['label']}: {info['name']} ({size_mb:.1f} MB)",
        "export": info,
    }


# --------------------------------------------------------------------------- registry

Command = Callable[[Any, dict, Ctx], dict]

COMMANDS: dict[str, Command] = {
    "cut_here": cut_here,
    "delete_here": delete_here,
    "zoom_here": zoom_here,
    "slowmo_here": slowmo_here,
    "speed_clip": speed_clip,
    "caption_here": caption_here,
    "edit_caption": edit_caption,
    "mark_here": mark_here,
    "nudge_last": nudge_last,
    "remove_fillers": remove_fillers,
    "find": find,
    "make_hook": make_hook,
    "set_caption_style": set_caption_style,
    "reframe": reframe,
    "apply_style": apply_style_cmd,
    "save_style": save_style_cmd,
    "undo": undo,
    "redo": redo,
    "status": status,
    "playback": playback,
    "export": export_cmd,
}
