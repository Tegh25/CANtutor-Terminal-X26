"""Footage transcription with word timestamps.

Provider order for CUT_TRANSCRIBER=auto: Backboard.io (spec default) ->
direct OpenAI Whisper -> local faster-whisper (offline, optional install) ->
none. With "none", Cut! still works: cuts snap to pauses, dead air is
removed from silence detection, and only word-level features are disabled.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import httpx

from . import config

log = logging.getLogger("cut.transcribe")


class TranscriptionError(RuntimeError):
    pass


def _clean(words: list[dict]) -> list[dict]:
    out = []
    for w in words:
        text = str(w.get("word", w.get("text", ""))).strip()
        try:
            start, end = float(w["start"]), float(w["end"])
        except (KeyError, TypeError, ValueError):
            continue
        if text and end >= start:
            out.append({"text": text, "start": round(start, 3), "end": round(max(end, start + 0.02), 3)})
    out.sort(key=lambda x: x["start"])
    return out


def _find_words(obj: Any) -> list[dict] | None:
    """Backboard nests the provider's verbose_json; find the first word list anywhere in it."""
    if isinstance(obj, dict):
        words = obj.get("words")
        if isinstance(words, list) and words and isinstance(words[0], dict) and "start" in words[0]:
            return words
        for v in obj.values():
            found = _find_words(v)
            if found:
                return found
    elif isinstance(obj, list):
        for v in obj:
            found = _find_words(v)
            if found:
                return found
    elif isinstance(obj, str) and obj.strip().startswith("{"):
        try:
            return _find_words(json.loads(obj))
        except json.JSONDecodeError:
            return None
    return None


def _backboard(audio: Path) -> list[dict]:
    voice = {"stt": {
        "provider": "openai",
        "model": "whisper-1",
        "response_format": "verbose_json",
        "timestamp_granularities": ["word"],
    }}
    with audio.open("rb") as fh:
        r = httpx.post(
            f"{config.BACKBOARD_URL}/threads/messages",
            headers={"X-API-Key": config.BACKBOARD_API_KEY},
            data={"voice": json.dumps(voice), "send_to_llm": "false", "content": "Transcribe this footage."},
            files={"audio_file": (audio.name, fh, "audio/mpeg")},
            timeout=180,
        )
    if r.status_code >= 400:
        raise TranscriptionError(f"Backboard STT returned {r.status_code}: {r.text[:200]}")
    words = _find_words(r.json())
    if not words:
        raise TranscriptionError("Backboard STT returned no word timestamps (check voice_records.stt.provider_output).")
    return _clean(words)


def _openai(audio: Path) -> list[dict]:
    with audio.open("rb") as fh:
        r = httpx.post(
            "https://api.openai.com/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {config.OPENAI_API_KEY}"},
            data={"model": "whisper-1", "response_format": "verbose_json", "timestamp_granularities[]": "word",
                  "prompt": "Um, uh, so, like, you know."},  # keeps disfluencies in the transcript
            files={"file": (audio.name, fh, "audio/mpeg")},
            timeout=180,
        )
    if r.status_code >= 400:
        raise TranscriptionError(f"OpenAI STT returned {r.status_code}: {r.text[:200]}")
    words = r.json().get("words") or []
    if not words:
        raise TranscriptionError("OpenAI STT returned no words.")
    return _clean(words)


_MODEL_CACHE: dict = {}


def _local_model(cls):
    """Load the local model once per process (it takes a few seconds)."""
    if config.LOCAL_WHISPER_MODEL not in _MODEL_CACHE:
        _MODEL_CACHE[config.LOCAL_WHISPER_MODEL] = cls(config.LOCAL_WHISPER_MODEL, device="cpu", compute_type="int8")
    return _MODEL_CACHE[config.LOCAL_WHISPER_MODEL]


def _local(audio: Path) -> list[dict]:
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError as exc:  # pragma: no cover - optional dependency
        raise TranscriptionError("faster-whisper is not installed (pip install -r requirements-local.txt).") from exc
    import subprocess

    import numpy as np

    # Decode with ffmpeg ourselves: faster-whisper's PyAV path breaks across `av` releases.
    pcm = subprocess.run(
        [config.FFMPEG, "-v", "error", "-i", str(audio), "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
        capture_output=True, check=True, timeout=300,
    ).stdout
    samples = np.frombuffer(pcm, dtype=np.float32)
    model = _local_model(WhisperModel)
    segments, _ = model.transcribe(samples, word_timestamps=True, vad_filter=False,
                                   initial_prompt="Um, uh, so, like, you know.")
    words = []
    for seg in segments:
        for w in seg.words or []:
            words.append({"word": w.word, "start": w.start, "end": w.end})
    return _clean(words)


def available_providers() -> list[str]:
    order = []
    if config.BACKBOARD_API_KEY:
        order.append("backboard")
    if config.OPENAI_API_KEY:
        order.append("openai")
    try:
        import faster_whisper  # type: ignore  # noqa: F401
        order.append("local")
    except ImportError:
        pass
    return order


def transcribe(audio: Path) -> tuple[list[dict], str]:
    """Returns (words, provider). Raises TranscriptionError only if a forced provider fails."""
    forced = config.TRANSCRIBER
    if forced == "none":
        return [], "none"
    providers = [forced] if forced in {"backboard", "openai", "local"} else available_providers()
    fns = {"backboard": _backboard, "openai": _openai, "local": _local}
    errors = []
    for name in providers:
        try:
            words = fns[name](audio)
            log.info("transcribed %s words via %s", len(words), name)
            return words, name
        except Exception as exc:  # try the next provider
            log.warning("transcription via %s failed: %s", name, exc)
            errors.append(f"{name}: {exc}")
            if forced == name:
                raise TranscriptionError(str(exc)) from exc
    if errors:
        raise TranscriptionError("; ".join(errors))
    return [], "none"
