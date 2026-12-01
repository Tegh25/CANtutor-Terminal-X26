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
    """Mono 16 kHz audio for transcription and cut timing.

    WAV (plain samples) keeps every time exact. An MP3 carries the encoder's start-up delay,
    which some ffmpeg builds (Windows' Media Foundation encoder) don't mark for removal: its
    audio then runs ~33 ms late against the video, and every cut lands that much late,
    leaving the start of each removed "um" in. MP3 is still written if asked for (.mp3).
    """
    codec = ["-c:a", "pcm_s16le"] if dst.suffix.lower() == ".wav" else ["-b:a", "48k"]
    _run([config.FFMPEG, "-y", "-v", "error", "-i", str(src), "-vn", "-ac", "1", "-ar", "16000", *codec, str(dst)])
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


# --------------------------------------------------------------------------- loudness envelope

HOP = 0.01  # seconds per envelope frame
_ENVELOPES: dict[str, tuple[float, object]] = {}


def envelope(audio: Path):
    """RMS loudness per 10 ms frame (numpy array), cached per file. None if numpy is missing."""
    try:
        import numpy as np
    except ImportError:
        return None
    key = str(audio)
    mtime = audio.stat().st_mtime
    hit = _ENVELOPES.get(key)
    if hit and hit[0] == mtime:
        return hit[1]
    pcm = subprocess.run([config.FFMPEG, "-v", "error", "-i", str(audio), "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
                         capture_output=True, timeout=300).stdout
    x = np.frombuffer(pcm, dtype=np.float32)
    hop = int(16000 * HOP)
    n = len(x) // hop
    if n == 0:
        return None
    rms = np.sqrt(np.mean(np.square(x[: n * hop].reshape(n, hop)), axis=1) + 1e-12)
    _ENVELOPES[key] = (mtime, rms)
    return rms


_VOICING: dict[str, tuple[float, object]] = {}


def voicing(audio: Path):
    """Pitch strength (0..1) per 10 ms frame, cached per file: voiced speech scores high,
    breaths and noise low. None if numpy is missing."""
    try:
        import numpy as np
    except ImportError:
        return None
    from .fillers import features

    key = str(audio)
    mtime = audio.stat().st_mtime
    hit = _VOICING.get(key)
    if hit and hit[0] == mtime:
        return hit[1]
    pcm = subprocess.run([config.FFMPEG, "-v", "error", "-i", str(audio), "-f", "f32le", "-ac", "1", "-ar", "16000", "-"],
                         capture_output=True, timeout=300).stdout
    pitch = features(np.frombuffer(pcm, dtype=np.float32))[1]
    _VOICING[key] = (mtime, pitch)
    return pitch


def quiet_point(env, t: float, before: float, after: float) -> float:
    """The quietest moment in [t+before, t+after]: the safest place to start or end a cut."""
    lo, hi = max(0, int((t + before) / HOP)), min(len(env) - 1, int((t + after) / HOP))
    if hi <= lo:
        return t
    window = env[lo:hi + 1]
    i = int(window.argmin())
    return round((lo + i) * HOP + HOP / 2, 3)


def verify_export(path: Path, expect_duration: float, expect_audio: bool, width: int, height: int) -> dict:
    """Check a finished export with ffprobe: H.264 video at the right size, AAC audio if expected,
    and the right length. Raises MediaError if anything is off."""
    out = _run([config.FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
               timeout=60).stdout
    info = json.loads(out)
    streams = info.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    problems = []
    if video is None or video.get("codec_name") != "h264":
        problems.append("no H.264 video stream")
    elif (int(video.get("width", 0)), int(video.get("height", 0))) != (width, height):
        problems.append(f"video is {video.get('width')}×{video.get('height')}, expected {width}×{height}")
    if expect_audio and (audio is None or audio.get("codec_name") != "aac"):
        problems.append("audio track missing")
    duration = float(info.get("format", {}).get("duration") or 0)
    if abs(duration - expect_duration) > max(0.25, expect_duration * 0.02):
        problems.append(f"length is {duration:.2f}s, expected {expect_duration:.2f}s")
    if audio is not None and video is not None:
        a_dur, v_dur = float(audio.get("duration") or duration), float(video.get("duration") or duration)
        if abs(a_dur - v_dur) > 0.2:
            problems.append(f"audio ({a_dur:.2f}s) and video ({v_dur:.2f}s) lengths differ")
    if problems:
        raise MediaError("Export check failed: " + "; ".join(problems))
    return {"duration": round(duration, 3), "width": width, "height": height,
            "video": video.get("codec_name"), "audio": audio.get("codec_name") if audio else None}
