"""Where videos come from: folders on this Mac (including synced cloud drives), earlier
projects, and direct links.

Voice can only open what a scan of the library folders found, never an arbitrary path.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import shutil
import socket
import tempfile
import time
from pathlib import Path
from typing import Callable
from urllib.parse import parse_qsl, unquote, urlencode, urljoin, urlsplit, urlunsplit

import httpx

from . import config, media
from .project import Project, store

SKIP_DIRS = {"node_modules", "Library", "__pycache__"}
MAX_DEPTH = 3
MAX_FILES = 4000
CONTENT_TYPES = {"video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm",
                 "video/x-matroska": ".mkv", "video/x-m4v": ".m4v"}

# Set by the API layer: transcribe, build the preview and tell the editor.
start_processing: Callable[[Project], None] = lambda project: None


class LibraryError(ValueError):
    """An actionable failure; the message is what the user hears."""


# --------------------------------------------------------------------------- local + synced cloud folders

def roots() -> list[tuple[str, Path]]:
    """(label, folder) pairs. CUT_LIBRARY_DIRS replaces the defaults."""
    custom = os.environ.get("CUT_LIBRARY_DIRS", "").strip()
    if custom:
        found = [(Path(p).name or p, Path(p).expanduser()) for p in custom.split(os.pathsep) if p.strip()]
    else:
        home = Path.home()
        found = [("Movies", home / "Movies"), ("Videos", home / "Videos"), ("Downloads", home / "Downloads"),
                 ("Desktop", home / "Desktop"), ("Samples", config.BACKEND_DIR.parent / "samples"),
                 ("iCloud", home / "Library" / "Mobile Documents" / "com~apple~CloudDocs")]
        cloud = home / "Library" / "CloudStorage"  # Google Drive, Dropbox, OneDrive
        if cloud.is_dir():
            found += [(p.name.split("-")[0], p) for p in sorted(cloud.iterdir()) if p.is_dir()]
    return [(label, path) for label, path in found if path.is_dir()]


def in_library(path: Path) -> bool:
    """Is this file inside one of the library folders? Symlinks and `..` are resolved first.

    CUT_IMPORT_ANYWHERE=1 turns the check off (development only).
    """
    if os.environ.get("CUT_IMPORT_ANYWHERE") == "1":
        return True
    try:
        resolved = path.resolve()
        return any(resolved.is_relative_to(root.resolve()) for _, root in roots())
    except (OSError, ValueError):
        return False


def scan() -> list[dict]:
    """Every video in the library folders, newest first."""
    out: list[dict] = []
    seen: set[Path] = set()
    visited = 0
    for label, root in roots():
        base_depth = len(root.parts)
        for folder, dirs, files in os.walk(root, onerror=lambda _e: None):
            here = Path(folder)
            dirs[:] = [d for d in dirs if not d.startswith(".") and d not in SKIP_DIRS
                       and (here / d).resolve() != config.DATA_DIR]
            if len(here.parts) - base_depth >= MAX_DEPTH:
                dirs[:] = []
            for name in files:
                visited += 1
                if name.startswith(".") or Path(name).suffix.lower() not in config.VIDEO_EXTENSIONS:
                    continue
                path = (here / name).resolve()
                if path in seen:
                    continue
                try:
                    stat = path.stat()
                except OSError:
                    continue
                seen.add(path)
                out.append({"name": name, "path": str(path), "where": label, "bytes": stat.st_size,
                            "modified": stat.st_mtime})
            if visited >= MAX_FILES:
                break
    return sorted(out, key=lambda v: v["modified"], reverse=True)


def _tokens(text: str) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9]+", text.lower()) if t]


def search(query: str | None, videos: list[dict]) -> list[dict]:
    """Videos whose name or folder matches the words in query, best first."""
    ignore = {"the", "a", "my", "video", "clip", "file", "one", "from", "in", "on", "open",
              "latest", "newest", "recent", "last"}
    wanted = [t for t in _tokens(query or "") if t not in ignore]
    if not wanted:
        return videos
    scored = []
    for v in videos:
        hay = " ".join(_tokens(f"{v['name']} {v['where']}"))
        hits = sum(1 for t in wanted if t in hay)
        if hits:
            scored.append((hits, v["modified"], v))
    best = max((s[0] for s in scored), default=0)
    return [v for hits, _, v in sorted(scored, key=lambda s: (s[0], s[1]), reverse=True) if hits == best]


# --------------------------------------------------------------------------- opening

def _existing(origin: str, size: int) -> Project | None:
    """An earlier project made from the same file, so reopening keeps its edits."""
    for meta_path in sorted(config.DATA_DIR.glob("*/meta.json"), reverse=True):
        try:
            meta = json.loads(meta_path.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        if meta.get("origin") == origin and meta.get("origin_bytes") == size and meta.get("status") != "error":
            project = store.get(meta["id"])
            if project and project.source_path.exists():
                return project
    return None


def _new_project(name: str, source: Path, origin: str, size: int) -> Project:
    project = Project.create(name, src_path=source)
    project.meta.update(origin=origin, origin_bytes=size)
    project.save_meta()
    store.add(project)
    start_processing(project)
    return project


def open_file(path: str) -> tuple[Project, bool]:
    """Make a local video the current project. Returns (project, reopened)."""
    source = Path(path)
    if source.suffix.lower() not in config.VIDEO_EXTENSIONS or not source.is_file():
        raise LibraryError(f"{source.name} isn't there any more.")
    size = source.stat().st_size
    project = _existing(str(source), size)
    if project:
        store.set_current(project.id)
        return project, True
    try:
        media.probe(source)
    except Exception as exc:
        raise LibraryError(f"Couldn't read {source.name} as a video.") from exc
    return _new_project(source.name, source, str(source), size), False


# --------------------------------------------------------------------------- cloud links

def direct_url(url: str) -> str:
    """Turn common share links into direct downloads."""
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    if host.endswith("dropbox.com"):
        query = dict(parse_qsl(parts.query))
        query["dl"] = "1"
        return urlunsplit(parts._replace(query=urlencode(query)))
    if host == "drive.google.com":
        match = re.search(r"/file/d/([\w-]+)", parts.path)
        file_id = match.group(1) if match else dict(parse_qsl(parts.query)).get("id")
        if file_id:
            return "https://drive.google.com/uc?" + urlencode({"export": "download", "id": file_id})
    return url


def check_url(url: str) -> None:
    """Only http(s) to public addresses, so a link can't be used to reach this machine or its network."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise LibraryError("Give me a full http or https link to a video.")
    if os.environ.get("CUT_ALLOW_PRIVATE_URLS") == "1":
        return
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80),
                                   proto=socket.IPPROTO_TCP)
    except (socket.gaierror, ValueError) as exc:
        raise LibraryError(f"I couldn't find the server {parts.hostname}.") from exc
    if any(not ipaddress.ip_address(info[4][0].split("%")[0]).is_global for info in infos):
        raise LibraryError("That link points at this computer or a private network, so I won't fetch it.")


def _filename(url: str, headers: httpx.Headers) -> str:
    match = re.search(r"""filename\*?=(?:UTF-8'')?"?([^";]+)""", headers.get("content-disposition", ""), re.I)
    name = Path(unquote(match.group(1) if match else urlsplit(url).path)).name or "download"
    content_type = headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type == "text/html":
        raise LibraryError("That link opens a web page, not a video file. Use a direct download link.")
    if Path(name).suffix.lower() not in config.VIDEO_EXTENSIONS:
        ext = CONTENT_TYPES.get(content_type)
        if not ext:
            raise LibraryError("That link doesn't look like a video file.")
        name = f"{Path(name).stem or 'download'}{ext}"
    return name[-80:]


def open_url(url: str) -> tuple[Project, bool]:
    """Download a direct video link and make it the current project."""
    origin = url.strip()
    limit = int(os.environ.get("CUT_MAX_DOWNLOAD_MB", "1000")) * 1_000_000
    deadline = time.monotonic() + 12 * 60
    current = direct_url(origin)
    with tempfile.TemporaryDirectory() as tmp, httpx.Client(timeout=30, follow_redirects=False) as client:
        for _hop in range(6):
            check_url(current)  # every redirect is checked too
            try:
                with client.stream("GET", current) as response:
                    if response.is_redirect:
                        current = urljoin(current, response.headers.get("location", ""))
                        continue
                    if response.status_code != 200:
                        raise LibraryError(f"The link answered {response.status_code}. Is it shared publicly?")
                    name = _filename(current, response.headers)
                    target = Path(tmp) / f"download{Path(name).suffix.lower()}"
                    size = 0
                    with target.open("wb") as handle:
                        for chunk in response.iter_bytes():
                            size += len(chunk)
                            if size > limit:
                                raise LibraryError(f"That video is over {limit // 1_000_000} MB.")
                            if time.monotonic() > deadline:
                                raise LibraryError("The download took too long.")
                            handle.write(chunk)
            except httpx.HTTPError as exc:
                raise LibraryError(f"The download failed: {exc}") from exc
            existing = _existing(origin, size)
            if existing:
                store.set_current(existing.id)
                return existing, True
            try:
                media.probe(target)
            except Exception as exc:
                raise LibraryError("The download isn't a readable video.") from exc
            return _new_project(name, target, origin, size), False
    raise LibraryError("That link redirects too many times.")


def free_space_mb() -> int:
    return shutil.disk_usage(config.DATA_DIR).free // 1_000_000
