"""Thin wrappers around ffmpeg / ffprobe."""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

from . import config


class MediaError(RuntimeError):
    pass


def _run(args: list[str], timeout: float = 600) -> subprocess.CompletedProcess:
    proc = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    if proc.returncode != 0:
        tail = (proc.stderr or "").strip().splitlines()[-6:]
        raise MediaError(f"{Path(args[0]).name} failed: " + " | ".join(tail))
    return proc


def probe(path: Path) -> dict:
    out = _run([
        config.FFPROBE, "-v", "error", "-print_format", "json",
        "-show_format", "-show_streams", str(path),
    ], timeout=60).stdout
    info = json.loads(out)
    video = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), None)
    audio = next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), None)
    if video is None:
        raise MediaError("That file has no video stream.")
    duration = float(info.get("format", {}).get("duration") or video.get("duration") or 0)
    if duration <= 0:
        raise MediaError("Could not read the video duration.")
    width, height = int(video["width"]), int(video["height"])
    # Respect phone-video rotation metadata so 9:16 footage isn't treated as 16:9.
    rotation = 0
    for sd in video.get("side_data_list", []) or []:
        if "rotation" in sd:
            rotation = int(sd["rotation"])
    if abs(rotation) % 180 == 90:
        width, height = height, width
    fps = 30.0
    rate = video.get("avg_frame_rate") or video.get("r_frame_rate") or "30/1"
    try:
        num, den = rate.split("/")
        if float(den):
            fps = float(num) / float(den)
    except (ValueError, ZeroDivisionError):
        pass
    return {
        "duration": round(duration, 3),
        "width": width,
        "height": height,
        "fps": round(fps, 3) if fps > 0 else 30.0,
        "has_audio": audio is not None,
    }


def extract_audio(src: Path, dst: Path) -> Path:
    """Mono 16 kHz MP3 — small enough for the 25 MB transcription upload limit."""
    _run([config.FFMPEG, "-y", "-v", "error", "-i", str(src), "-vn", "-ac", "1", "-ar", "16000",
          "-b:a", "48k", str(dst)])
    return dst


def detect_silences(audio: Path, noise_db: float = -35.0, min_duration: float = 0.5) -> list[list[float]]:
    proc = subprocess.run(
        [config.FFMPEG, "-v", "info", "-i", str(audio), "-af",
         f"silencedetect=noise={noise_db}dB:d={min_duration}", "-f", "null", "-"],
        capture_output=True, text=True, timeout=300,
    )
    silences: list[list[float]] = []
    start = None
    for line in proc.stderr.splitlines():
        m = re.search(r"silence_start: (-?[\d.]+)", line)
        if m:
            start = max(0.0, float(m.group(1)))
            continue
        m = re.search(r"silence_end: ([\d.]+)", line)
        if m and start is not None:
            silences.append([round(start, 3), round(float(m.group(1)), 3)])
            start = None
    return silences


def make_proxy(src: Path, dst: Path) -> Path:
    """720p H.264 with a keyframe every 0.5 s so browser seeking is instant and exact."""
    tmp = dst.with_suffix(".tmp.mp4")
    _run([config.FFMPEG, "-y", "-v", "error", "-i", str(src),
          "-vf", "scale='min(1280,iw)':-2", "-r", "30", "-g", "15", "-keyint_min", "15",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
          "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(tmp)], timeout=1800)
    tmp.replace(dst)
    return dst


def thumbnail_jpeg(src: Path, at: float, width: int = 240) -> bytes:
    proc = subprocess.run(
        [config.FFMPEG, "-v", "error", "-ss", f"{max(0.0, at):.3f}", "-i", str(src), "-frames:v", "1",
         "-vf", f"scale={width}:-2", "-q:v", "7", "-f", "image2", "-c:v", "mjpeg", "-"],
        capture_output=True, timeout=30,
    )
    if proc.returncode != 0 or not proc.stdout:
        raise MediaError("Could not grab a preview frame.")
    return proc.stdout
