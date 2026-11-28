"""Runtime configuration, read from the environment (and backend/.env if present)."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")

DATA_DIR = Path(os.environ.get("CUT_DATA_DIR", BACKEND_DIR / "data")).resolve()
DATA_DIR.mkdir(parents=True, exist_ok=True)

FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
FFPROBE = os.environ.get("FFPROBE", "ffprobe")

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
