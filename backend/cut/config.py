"""Runtime configuration, read from the environment (and backend/.env if present)."""

from __future__ import annotations

import os
import shutil
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")

DATA_DIR = Path(os.environ.get("CUT_DATA_DIR", BACKEND_DIR / "data")).resolve()
DATA_DIR.mkdir(parents=True, exist_ok=True)

def _find_ffmpeg() -> tuple[str, str]:
    """ffmpeg/ffprobe from FFMPEG/FFPROBE, then PATH, then the static-ffmpeg pip package."""
    ff, fp = os.environ.get("FFMPEG"), os.environ.get("FFPROBE")
    if ff and fp:
        return ff, fp
    ff = ff or shutil.which("ffmpeg")
    fp = fp or shutil.which("ffprobe")
    if ff and fp:
        return ff, fp
    try:  # pip install static-ffmpeg (handy on Windows without winget/choco)
        from static_ffmpeg import run  # type: ignore

        sff, sfp = run.get_or_fetch_platform_executables_else_raise()
        return ff or sff, fp or sfp
    except Exception:
        return ff or "ffmpeg", fp or "ffprobe"


FFMPEG, FFPROBE = _find_ffmpeg()

# Backboard.io: one key for transcription + LLM calls (see the spec).
BACKBOARD_URL = os.environ.get("BACKBOARD_URL", "https://app.backboard.io/api").rstrip("/")
BACKBOARD_API_KEY = os.environ.get("BACKBOARD_API_KEY", "").strip()
BACKBOARD_MODEL = os.environ.get("BACKBOARD_MODEL", "gpt-4o-mini")

# Optional direct-OpenAI fallback, used only if Backboard is not configured.
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "").strip()
OPENAI_MODEL = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")

# auto | backboard | openai | local | none
TRANSCRIBER = os.environ.get("CUT_TRANSCRIBER", "auto").strip().lower()
LOCAL_WHISPER_MODEL = os.environ.get("CUT_LOCAL_WHISPER_MODEL", "base.en")
# Optional ISO 639-1 hint for footage transcription (blank = auto-detect).
TRANSCRIBE_LANGUAGE = os.environ.get("CUT_LANGUAGE", "").strip()

# The "here" problem: how far back in time a spoken command refers to.
# Agent/tool path: speech + ASR + agent routing + MCP call.
LATENCY_MS = int(os.environ.get("CUT_LATENCY_MS", "1200"))
# Hook path: we know the audio duration, so only ASR + hook overhead is added.
HOOK_OVERHEAD_MS = int(os.environ.get("CUT_HOOK_OVERHEAD_MS", "350"))
SNAP_WINDOW_S = float(os.environ.get("CUT_SNAP_WINDOW", "0.6"))

CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get("CUT_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if o.strip()
]

# Host names the API answers to. Anything else is refused (blocks DNS rebinding).
ALLOWED_HOSTS = [
    h.strip().lower()
    for h in os.environ.get("CUT_ALLOWED_HOSTS", "localhost,127.0.0.1,::1").split(",")
    if h.strip()
]

# Only these can be uploaded or imported, so the API can't be used to copy other files.
VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mpg", ".mpeg", ".mts", ".3gp"}
