"""Cut! backend API.

  POST /api/upload            upload a clip (becomes the current project)
  GET  /api/state             everything the web app renders
  POST /api/cmd/{name}        run a voice command (called by the VoiceOS MCP server)
  POST /api/style/observe     VoiceOS turnComplete receipts (style learning)
  WS   /ws                    live sync: playhead + hover in, state + events out
  GET  /files/...             media, proxies and exports (Range requests supported)
"""

from __future__ import annotations

import asyncio
import json
import logging
import subprocess
import sys
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import Body, FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import Headers
from starlette.websockets import WebSocketClose

from cut import commands as cmds
from cut import config, library, media, orchestrate, style, transcribe  # noqa: F401  (orchestrate adds commands)
from cut.commands import CommandError, Ctx, live
from cut.project import Project, store
from cut.timeline import compute_plan, refine_words, sentences

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("cut.api")

@asynccontextmanager
async def lifespan(_app: FastAPI):
    hub.loop = asyncio.get_running_loop()
    yield


class LocalOnly:
    """Refuse HTTP and WebSocket requests that another website could make from the user's browser.

    CORS alone is not enough: it does not cover WebSockets or "simple" POSTs such as file uploads.
    Requests without an Origin header (the VoiceOS server, curl, <video> playback) are allowed.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket") and not self._allowed(Headers(scope=scope)):
            if scope["type"] == "websocket":
                await WebSocketClose(code=1008)(scope, receive, send)
            else:
                await JSONResponse({"ok": False, "error": "Origin or host not allowed."},
                                   status_code=403)(scope, receive, send)
            return
        await self.app(scope, receive, send)

    @staticmethod
    def _allowed(headers: Headers) -> bool:
        try:
            host = urlsplit("//" + headers.get("host", "")).hostname
        except ValueError:
            return False
        origin = headers.get("origin")
        return host in config.ALLOWED_HOSTS and (origin is None or origin in config.CORS_ORIGINS)


app = FastAPI(title="Cut! backend", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS, allow_methods=["*"],
                   allow_headers=["*"])
app.add_middleware(LocalOnly)  # added last, so it runs first
app.mount("/files", StaticFiles(directory=str(config.DATA_DIR)), name="files")

runtime = {"latency_ms": config.LATENCY_MS}


# --------------------------------------------------------------------------- websocket hub

class Hub:
    def __init__(self):
        self.sockets: set[WebSocket] = set()
        self.loop: asyncio.AbstractEventLoop | None = None

    async def send_all(self, msg: dict) -> None:
        dead = []
        text = json.dumps(msg)
        for ws in list(self.sockets):
            try:
                await ws.send_text(text)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.sockets.discard(ws)

    def broadcast(self, msg: dict) -> None:
        """Thread-safe: callable from sync endpoints and worker threads."""
        if self.loop is None:
            return
        asyncio.run_coroutine_threadsafe(self.send_all(msg), self.loop)


hub = Hub()


def state_payload(project: Project | None) -> dict:
    if project is None:
        return {"type": "state", "project": None, "styles": sorted(style.list_styles().keys()),
                "config": {**runtime, "transcribers": transcribe.available_providers()}}
    meta = project.meta
    el = project.editlist
    plan = compute_plan(el, project.words) if el else None
    media_rel = project.media_path.relative_to(config.DATA_DIR).as_posix()
    return {
        "type": "state",
        "project": {
            "id": project.id,
            "filename": meta.get("filename"),
            "status": meta.get("status"),
            "error": meta.get("error"),
            "duration": meta.get("duration"),
            "width": meta.get("width"),
            "height": meta.get("height"),
            "has_audio": meta.get("has_audio"),
            "media_url": f"/files/{media_rel}",
            "proxy_ready": bool(meta.get("proxy")),
        },
        "transcript": {"status": project.transcript.get("status"), "provider": project.transcript.get("provider"),
                       "error": project.transcript.get("error")},
        "words": project.words,
        "sentences": sentences(project.words),
        "silences": project.silences,
        "editlist": el or None,
        "plan": plan,
        "can_undo": project.can_undo,
        "can_redo": project.can_redo,
        "exports": project.exports(),
        "styles": sorted(style.list_styles().keys()),
        "focus": live.focus_target(project.id),
        "config": {**runtime, "transcribers": transcribe.available_providers()},
    }


def push_state(project: Project | None = None) -> None:
    hub.broadcast(state_payload(project or store.current()))


def push_event(message: str, kind: str = "info", ok: bool = True, **extra) -> None:
    hub.broadcast({"type": "event", "message": message, "kind": kind, "ok": ok, "at": time.time(), **extra})


# --------------------------------------------------------------------------- upload + processing

def _process(project: Project) -> None:
    try:
        project.meta["status"] = "probing"
        project.save_meta()
        try:
            info = media.probe(project.source_path)
        except Exception:
            project.source_path.unlink(missing_ok=True)  # not a video: don't keep (or serve) the copy
            raise
        project.meta.update(info)
        project.meta["status"] = "processing"
        project.save_meta()
        project.init_editlist(info["duration"])
        push_state(project)

        proxy_thread = threading.Thread(target=_make_proxy, args=(project,), daemon=True)
        proxy_thread.start()

        if info["has_audio"]:
            audio = media.extract_audio(project.source_path, project.dir / "audio.mp3")
            project.silences = media.detect_silences(audio)
            project.save_silences()
            push_state(project)
            project.transcript = {"status": "running", "words": [], "provider": None}
            project.save_transcript()
            push_state(project)
            try:
                words, provider = transcribe.transcribe(audio)
                words = refine_words(words, project.silences)
                project.transcript = {"status": "done" if words else "unavailable", "words": words,
                                      "provider": provider}
            except transcribe.TranscriptionError as exc:
                project.transcript = {"status": "failed", "words": [], "provider": None, "error": str(exc)}
            project.save_transcript()
        else:
            project.transcript = {"status": "unavailable", "words": [], "provider": None, "error": "No audio track."}
            project.save_transcript()

        proxy_thread.join()
        project.meta["status"] = "ready"
        project.save_meta()
        push_state(project)
        t = project.transcript
        if t["status"] == "done":
            push_event(f"Ready · {len(t['words'])} words transcribed via {t['provider']}", "ready")
        else:
            push_event("Ready · no transcript (cuts snap to pauses). " + (t.get("error") or ""), "ready")
    except Exception as exc:
        log.exception("processing failed")
        project.meta["status"] = "error"
        project.meta["error"] = str(exc)
        project.save_meta()
        push_state(project)
        push_event(f"Processing failed: {exc}", "error", ok=False)


def _make_proxy(project: Project) -> None:
    try:
        media.make_proxy(project.source_path, project.dir / "proxy.mp4")
        project.meta["proxy"] = "proxy.mp4"
        project.save_meta()
        push_state(project)
    except Exception as exc:
        log.warning("proxy failed, playing the original: %s", exc)


def _process_in_background(project: Project) -> None:
    threading.Thread(target=_process, args=(project,), daemon=True).start()


library.start_processing = _process_in_background


def _require_video_name(name: str) -> None:
    if Path(name).suffix.lower() not in config.VIDEO_EXTENSIONS:
        raise HTTPException(400, "That isn't a supported video file. Use MP4 or MOV.")


@app.post("/api/upload")
def upload(file: UploadFile = File(...)):
    if not file.filename:
        raise HTTPException(400, "No file.")
    _require_video_name(file.filename)
    data = file.file.read()
    if not data:
        raise HTTPException(400, "Empty file.")
    project = Project.create(file.filename, data=data)
    store.add(project)
    threading.Thread(target=_process, args=(project,), daemon=True).start()
    push_event(f"Uploaded {file.filename}. Processing…", "upload")
    return {"ok": True, "id": project.id}


@app.post("/api/import")
def import_path(body: dict = Body(...)):
    """Load a clip that is already on disk (e.g. found by VoiceOS in Finder)."""
    path = Path(str(body.get("path", ""))).expanduser()
    if not path.is_file():
        raise HTTPException(400, f"No file at {path}")
    _require_video_name(path.name)
    try:
        media.probe(path)  # check before copying anything into the served data folder
    except Exception as exc:
        raise HTTPException(400, f"Couldn't read {path.name} as a video.") from exc
    project = Project.create(path.name, src_path=path)
    store.add(project)
    threading.Thread(target=_process, args=(project,), daemon=True).start()
    push_event(f"Imported {path.name}. Processing…", "upload")
    return {"ok": True, "id": project.id}


SAMPLE_CLIP = config.BACKEND_DIR.parent / "samples" / "demo.mp4"


@app.post("/api/sample")
def load_sample():
    """One-click demo: load samples/demo.mp4, generating it first on macOS if needed."""
    if not SAMPLE_CLIP.is_file():
        script = config.BACKEND_DIR.parent / "scripts" / "make_sample.sh"
        if sys.platform == "darwin" and script.is_file():
            proc = subprocess.run(["/bin/bash", str(script)], capture_output=True, text=True, timeout=180)
            if proc.returncode != 0 or not SAMPLE_CLIP.is_file():
                raise HTTPException(500, "Couldn't generate the sample clip. Drop in your own video instead.")
        else:
            raise HTTPException(404, "No sample clip on this machine. Drop in your own video instead.")
    return import_path({"path": str(SAMPLE_CLIP)})


@app.get("/api/state")
def get_state():
    return state_payload(store.current())


@app.get("/api/projects")
def list_projects():
    out = []
    for meta_path in sorted(config.DATA_DIR.glob("*/meta.json"), reverse=True):
        try:
            meta = json.loads(meta_path.read_text())
            out.append({k: meta.get(k) for k in ("id", "filename", "duration", "status", "created")})
        except json.JSONDecodeError:
            continue
    cur = store.current()
    return {"projects": out, "current": cur.id if cur else None}


@app.post("/api/projects/{pid}/select")
def select_project(pid: str):
    proj = store.get(pid)
    if proj is None:
        raise HTTPException(404, "No such project.")
    store.set_current(pid)
    push_state(proj)
    return {"ok": True}


@app.get("/api/health")
def health():
    cur = store.current()
    return {"ok": True, "project": cur.id if cur else None, "editor_connected": live.clients > 0,
            "transcribers": transcribe.available_providers()}


@app.get("/api/config")
def get_config():
    return runtime


@app.post("/api/config")
def set_config(body: dict = Body(...)):
    if "latency_ms" in body:
        runtime["latency_ms"] = max(0, min(5000, int(body["latency_ms"])))
        config.LATENCY_MS = runtime["latency_ms"]
    push_state()
    return runtime


# --------------------------------------------------------------------------- commands

@app.post("/api/cmd/{name}")
def run_command(name: str, body: dict | None = Body(default=None)):
    fn = cmds.COMMANDS.get(name)
    if fn is None:
        raise HTTPException(404, f"Unknown command '{name}'.")
    body = body or {}
    args = body.get("args", {k: v for k, v in body.items() if k not in ("latency_ms", "source")}) or {}
    source = str(body.get("source", "tool"))
    latency = body.get("latency_ms")
    if latency is None and source == "web":
        latency = 0  # typed in the editor: no speech or agent delay to compensate for
    ctx = Ctx(source=source, latency_ms=latency)
    project = store.current()
    if name == "export":
        push_event(f"Exporting for {args.get('platform', 'tiktok')}…", "export_started")
    try:
        out = fn(project, args, ctx)
    except CommandError as exc:
        push_event(str(exc), name, ok=False)
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)
    except (ValueError, TypeError, media.MediaError) as exc:
        push_event(str(exc), name, ok=False)
        return JSONResponse({"ok": False, "error": str(exc)}, status_code=400)
    except Exception as exc:  # unexpected: still give the user a sentence
        log.exception("command %s failed", name)
        push_event(f"{name} failed: {exc}", name, ok=False)
        return JSONResponse({"ok": False, "error": f"{name} failed: {exc}"}, status_code=500)
    push_state()  # the command may have switched projects
    extra = {}
    if out.get("seek") is not None:
        extra["seek"] = out["seek"]
    if out.get("seek_out") is not None:
        extra["seek_out"] = out["seek_out"]
    if out.get("export"):
        extra["export"] = out["export"]
    if out.get("control"):
        extra["control"] = out["control"]
    if out.get("library"):
        extra["library"] = out["library"]
    if out.get("opened"):
        extra["opened"] = True
    push_event(out.get("message", name), name, ok=True, source=ctx.source, **extra)
    return {"ok": True, "result": out.get("result", {}), "card": out.get("card", []),
            "message": out.get("message", "")}


@app.post("/api/style/observe")
def observe(body: dict = Body(...)):
    res = style.observe(str(body.get("transcript", "")), body.get("tools") or [])
    if res.get("suggestion"):
        push_event(res["suggestion"], "style_suggestion")
    return {"ok": True, **res}


# --------------------------------------------------------------------------- websocket

@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    hub.sockets.add(ws)
    live.clients = len(hub.sockets)
    try:
        await ws.send_text(json.dumps(state_payload(store.current())))
        while True:
            msg = json.loads(await ws.receive_text())
            kind = msg.get("type")
            if kind == "playhead":
                live.playhead = {"src": float(msg.get("src", 0)), "out": float(msg.get("out", 0)),
                                 "playing": bool(msg.get("playing")), "received": time.monotonic()}
            elif kind == "hover":
                live.hover = {"target": msg.get("target"), "received": time.monotonic()}
            elif kind == "ping":
                await ws.send_text(json.dumps({"type": "pong", "t": msg.get("t")}))
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        log.info("socket closed: %s", exc)
    finally:
        hub.sockets.discard(ws)
        live.clients = len(hub.sockets)
