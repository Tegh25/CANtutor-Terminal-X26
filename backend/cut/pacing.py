"""Where to cut when tightening a talking clip, so the result still sounds like a person.

Speech and silence come from the audio itself (10 ms loudness frames), not from the
transcript's word times, which can be off by half a second. The transcript only says
what kind of break each pause is: the end of a sentence, a clause (a comma, or a
hesitation that was removed), or a gap between words.

Every pause is shortened to a target length for its kind instead of being removed
outright: people breathe longer between sentences than between words. The kept part
is split around the cut, a little more after the last word (so it can ring out) than
before the next one. Hesitations are always removed whole, and nothing that sounds like
speech is ever cut.
"""
from __future__ import annotations

import re

import numpy as np

from .fillers import voice_threshold
from .timeline import is_filler

FRAME = 0.01
# Seconds of pause kept, by kind of break. "relaxed"/"fast" are the same rhythm, scaled.
TARGETS = {"sentence": 0.42, "clause": 0.26, "word": 0.16, "edge": 0.18}
PACES = {"fast": 0.6, "natural": 1.0, "relaxed": 1.5}
HEAD = 0.55               # share of a kept pause that stays after the previous word
GUARD = 0.04              # never cut this close to speech (soft consonants, breaths into words)
SOFT_REACH = 0.15         # quiet sound inside a word counts as speech only this close to louder sound
BREATH_MAX = 0.6          # a breath or click on its own in a pause is shorter than this
UNVOICED = 0.45           # ...and has no frame with pitch strength above this
WORTH = 0.06              # don't make a cut that saves less than this
# Every cut inside a take is a visible jump in the picture. Shortening a pause by less
# than this isn't worth one (scaled by pace: fast cuts smaller pauses, relaxed fewer).
MIN_JUMP = 0.25


def kind_of_break(prev_text: str | None, had_filler: bool) -> str:
    if prev_text is None:
        return "edge"
    t = prev_text.strip()
    if re.search(r"[.!?]['\"”’)]*$", t):
        return "sentence"
    if had_filler or re.search(r"[,;:—–-]['\"”’)]*$", t):
        return "clause"
    return "word"


def speech_mask(env: np.ndarray, words: list[dict], exclude: np.ndarray | None = None,
                pitch: np.ndarray | None = None) -> np.ndarray:
    """True for frames that are (or could be) speech. Frames in `exclude` (hesitations) never are.

    With `pitch` (pitch strength per frame), a short burst of sound in a pause that has no
    voice in it at all and lies outside every word, a breath or a click, counts as part of
    the pause, so a pause with a breath in it is shortened like any other.
    """
    voice = env > voice_threshold(env)
    # Inside a word, quieter sound still counts (soft consonants, trailing breath).
    soft = env > voice_threshold(env, under_room=3.0, under_speech=0.01)
    inside = np.zeros(env.size, bool)
    for w in words:
        if not is_filler(w["text"]):
            inside[max(0, int(w["start"] / FRAME)): int(w["end"] / FRAME) + 1] = True
    # ...but only next to louder sound: a word's span from the transcript can be stretched
    # over a whole pause, and the silence in it is still silence.
    near = _grow(voice if exclude is None else voice & ~exclude, int(round(SOFT_REACH / FRAME)))
    mask = voice | (soft & inside & near)
    if exclude is not None:
        mask &= ~exclude
    if pitch is not None and pitch.size:
        p = np.zeros(env.size, np.float32)
        p[: min(env.size, pitch.size)] = pitch[: env.size]
        i, n = 0, mask.size
        while i < n:
            if not mask[i]:
                i += 1
                continue
            j = i
            while j < n and mask[j]:
                j += 1
            if j - i <= int(BREATH_MAX / FRAME) and not inside[i:j].any() and p[i:j].max() < UNVOICED:
                mask[i:j] = False
            i = j
    mask = _grow(mask, int(round(GUARD / FRAME)))  # never cut right up against speech
    if exclude is not None:
        mask &= ~exclude
    return mask


def _with_fading_tails(filler: np.ndarray, voice: np.ndarray, env: np.ndarray, reach: int = 12) -> np.ndarray:
    """A hesitation's sound often runs on a little past where its word ends ("uhh-h").
    Sound that continues straight on from its end, no louder than the hesitation itself,
    for at most `reach` frames and then stops, belongs to it. Anything longer or louder is
    a word starting and is left alone, and nothing before a hesitation is ever taken."""
    out = filler.copy()
    n = filler.size
    ends = np.flatnonzero(filler[:-1] & ~filler[1:])
    for e in ends:
        start = e
        while start > 0 and filler[start - 1]:
            start -= 1
        level = float(np.median(env[start:e + 1]))
        j = e + 1
        while j < n and voice[j] and env[j] <= level and j - e <= reach:
            j += 1
        if j > e + 1 and (j >= n or not voice[j]) and j - e <= reach:
            out[e + 1:j] = True
    return out


def _grow(mask: np.ndarray, frames: int) -> np.ndarray:
    """Widen every True run by `frames` on each side."""
    if not frames or not mask.any():
        return mask.copy()
    idx = np.flatnonzero(mask)
    grown = np.zeros_like(mask)
    for d in range(-frames, frames + 1):
        j = idx + d
        grown[j[(j >= 0) & (j < mask.size)]] = True
    return grown


def plan_cuts(env: np.ndarray, words: list[dict], duration: float, pace: float = 1.0,
              fillers: bool = True, pauses: bool = True,
              filler_spans: list[list[float]] | None = None,
              pitch: np.ndarray | None = None) -> list[tuple[float, float, str]]:
    """Cut ranges (start, end, reason) for a cleanup. reason is "filler" or "dead air"."""
    n = min(env.size, int(np.ceil(duration / FRAME)))
    if n == 0:
        return []
    env = env[:n]
    filler = np.zeros(n, bool)
    if fillers:
        spans = filler_spans if filler_spans is not None else \
            [[w["start"], w["end"]] for w in words if is_filler(w["text"])]
        for a, b in spans:
            filler[max(0, int(round(a / FRAME))): min(n, int(round(b / FRAME)))] = True
        filler = _with_fading_tails(filler, env > voice_threshold(env), env)
    speech = speech_mask(env, words, exclude=filler, pitch=pitch)
    # Silence the speech mask keeps as a safety margin next to words is still heard as pause.
    hush = env <= voice_threshold(env, under_room=3.0, under_speech=0.01)
    ends = sorted((w["end"], w["text"]) for w in words if not is_filler(w["text"]))

    cuts: list[tuple[float, float, str]] = []
    i = 0
    while i < n:
        if speech[i]:
            i += 1
            continue
        j = i
        while j < n and not speech[j]:
            j += 1
        before = 0
        while i - before - 1 >= 0 and speech[i - before - 1] and hush[i - before - 1]:
            before += 1
        after = 0
        while j + after < n and speech[j + after] and hush[j + after]:
            after += 1
        cuts += _shape(i, j, n, filler, ends, pace, fillers, pauses, before, after)
        i = j
    return _merge(cuts)


def _shape(i: int, j: int, n: int, filler: np.ndarray, ends: list, pace: float,
           fillers: bool, pauses: bool, lead: int = 0, trail: int = 0) -> list[tuple[float, float, str]]:
    """Cuts inside one stretch of non-speech frames [i, j). `lead`/`trail`: silent frames just
    outside it (the margins kept next to words), which count towards the pause people hear."""
    run = filler[i:j]
    has_filler = bool(run.any())
    if not has_filler and not pauses:
        return []
    quiet = np.flatnonzero(~run) + i  # silent frames, in order
    at_edge = i == 0 or j == n
    prev = None
    if i > 0:
        t0 = i * FRAME
        before = [txt for e, txt in ends if e <= t0 + 0.3]
        prev = before[-1] if before else ""
    kind = kind_of_break(None if at_edge else prev, has_filler)
    target = TARGETS[kind] * pace
    keep = np.zeros(j - i, bool)
    k = int(round(target / FRAME))
    if i == 0:
        head_n, tail_n = 0, k        # before the first word: keep a beat before speech
    elif j == n:
        head_n, tail_n = k, 0        # after the last word: let it ring out
    elif run[0] and not run[-1]:
        head_n, tail_n = 0, k        # hesitation glued to the word before: keep the pause after it,
    elif run[-1] and not run[0]:     # so one cut takes the hesitation and the extra pause together
        head_n, tail_n = k, 0
    else:
        head_n = int(round(k * HEAD))
        tail_n = k - head_n
    # The margins next to the words already give part of the pause.
    margin_before, margin_after = (lead if i > 0 else 0), (trail if j < n else 0)
    if head_n == 0:
        tail_n = max(0, tail_n - margin_before - margin_after)
    elif tail_n == 0:
        head_n = max(0, head_n - margin_before - margin_after)
    else:
        head_n, tail_n = max(0, head_n - margin_before), max(0, tail_n - margin_after)
    # Whether a new jump is worth making is judged on the pause itself, as before, so there are
    # no more jumps than there were. Once a cut is made anyway (a hesitation, the clip's ends),
    # the pause left is the target as heard, the margins next to the words included.
    free = has_filler or at_edge
    excess = (quiet.size - head_n - tail_n) * FRAME if free else quiet.size * FRAME - target
    worth = WORTH if free else MIN_JUMP * pace
    if not pauses or excess <= worth:
        keep[quiet - i] = True  # the pause is already short: only the hesitation goes
    else:
        keep[quiet[:head_n] - i] = True
        if tail_n:
            keep[quiet[-tail_n:] - i] = True
    out = []
    a = None
    for f in range(j - i + 1):
        cut_here = f < j - i and not keep[f]
        if cut_here and a is None:
            a = f
        elif not cut_here and a is not None:
            reason = "filler" if run[a:f].all() else "dead air"
            out.append(((i + a) * FRAME, (i + f) * FRAME, reason))
            a = None
    return out


def _merge(cuts: list[tuple[float, float, str]]) -> list[tuple[float, float, str]]:
    out: list[list] = []
    for a, b, r in sorted(cuts):
        if b - a < 0.03:
            continue
        if out and a - out[-1][1] < 0.02:
            out[-1][1] = max(out[-1][1], b)
            if r != out[-1][2]:
                out[-1][2] = "dead air"
        else:
            out.append([a, b, r])
    return [(round(a, 3), round(b, 3), r) for a, b, r in out]
