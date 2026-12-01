"""The local speech model: where it lives, whether it's ready, and fetching it once.

The model is stored next to the app (backend/models/<name>/) rather than in a
hidden cache, so it's easy to see, move or delete, and Cut! works offline once
it's there. Run `python -m cut.models` to fetch it ahead of time.
"""

from __future__ import annotations

import shutil
import sys
import threading
from pathlib import Path

from . import config

# Approximate download sizes, shown before fetching (model.bin + tokenizer files).
SIZES_MB = {"tiny.en": 75, "base.en": 145, "small.en": 485, "tiny": 75, "base": 145, "small": 485}
REQUIRED = ("model.bin", "config.json", "tokenizer.json")

_lock = threading.Lock()


def name() -> str:
    return config.LOCAL_WHISPER_MODEL


def path(model: str | None = None) -> Path:
    return config.MODEL_DIR / (model or name())


def engine_installed() -> bool:
    try:
        import faster_whisper  # type: ignore  # noqa: F401
    except ImportError:
        return False
    return True


def ready(model: str | None = None) -> bool:
    p = path(model)
    return all((p / f).is_file() and (p / f).stat().st_size > 0 for f in REQUIRED)


def status() -> dict:
    model = name()
    return {
        "engine": "faster-whisper",
        "model": model,
        "installed": engine_installed(),
        "ready": ready(model),
        "download_mb": SIZES_MB.get(model),
    }


def ensure(model: str | None = None) -> Path:
    """Return the model folder, downloading it first if needed (one time)."""
    model = model or name()
    target = path(model)
    if ready(model):
        return target
    with _lock:
        if ready(model):
            return target
        if not engine_installed():
            raise RuntimeError("The local speech engine isn't installed. Run scripts/dev.ps1 (or dev.sh) once.")
        from faster_whisper.utils import download_model  # type: ignore

        partial = target.with_name(target.name + ".partial")
        partial.mkdir(parents=True, exist_ok=True)
        try:
            download_model(model, output_dir=str(partial))
        except Exception as exc:
            raise RuntimeError(
                f"Couldn't download the speech model ({model}, about {SIZES_MB.get(model, '?')} MB). "
                f"Connect to the internet once, then try again. ({exc.__class__.__name__})"
            ) from exc
        if target.exists():
            shutil.rmtree(target)
        partial.rename(target)
    return target


def main() -> int:
    s = status()
    if not s["installed"]:
        print("  Speech engine: not installed (pip install -r requirements.txt)")
        return 1
    if s["ready"]:
        print(f"  Speech model: {s['model']} ready (local, works offline)")
        return 0
    print(f"  Speech model: downloading {s['model']} once (about {s['download_mb']} MB)...")
    try:
        ensure()
    except RuntimeError as exc:
        print(f"  Speech model: {exc}")
        return 1
    print(f"  Speech model: {s['model']} ready (local, works offline)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
