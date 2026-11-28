"""The orchestrator commands: finding and opening footage, focus, planned edits and autopilot."""

import functools
import http.server
import os
import subprocess
import threading
import time
from pathlib import Path

import pytest

os.environ.setdefault("CUT_DATA_DIR", f"/tmp/cut-test-{os.getpid()}")
os.environ["CUT_TRANSCRIBER"] = "none"

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402
from cut import library, llm, orchestrate  # noqa: E402
from cut.commands import live  # noqa: E402
from cut.project import store  # noqa: E402

WORDS = [
    {"text": "Welcome", "start": 0.2, "end": 0.6}, {"text": "back.", "start": 0.7, "end": 1.0},
    {"text": "Why", "start": 2.0, "end": 2.3}, {"text": "is", "start": 2.35, "end": 2.45},
    {"text": "it", "start": 2.5, "end": 2.6}, {"text": "free?", "start": 2.65, "end": 3.2},
    {"text": "Thanks", "start": 4.6, "end": 5.0}, {"text": "for", "start": 5.05, "end": 5.2},
    {"text": "watching.", "start": 5.25, "end": 5.8},
]


@pytest.fixture(scope="module")
def footage(tmp_path_factory) -> Path:
    folder = tmp_path_factory.mktemp("footage")
    for name, size in (("interview.mp4", "320x180"), ("beach trip.mov", "240x136")):
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=size={size}:rate=30:duration=6",
                        "-f", "lavfi", "-i", "sine=frequency=330:duration=6", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-c:a", "aac", "-shortest", str(folder / name)], check=True)
    os.utime(folder / "beach trip.mov", (time.time() - 3600, time.time() - 3600))
    (folder / "notes.txt").write_text("not a video")
    return folder


@pytest.fixture(autouse=True)
def isolate(footage, monkeypatch):
    monkeypatch.setenv("CUT_LIBRARY_DIRS", str(footage))
    monkeypatch.setattr(llm, "ask_json", lambda *a, **k: None)  # never call a real model from tests
    live.playhead = live.hover = live.focus = None
    orchestrate._last_listing = []


@pytest.fixture(scope="module")
def client():
    with TestClient(main.app, base_url="http://localhost") as c:
        yield c


def cmd(client, _name, **args):
    return client.post(f"/api/cmd/{_name}", json={"args": args}).json()


def wait_ready(client):
    end = time.time() + 60
    while time.time() < end:
        project = client.get("/api/state").json()["project"]
        if project and project["status"] in ("ready", "error"):
            assert project["status"] == "ready", project
            return
        time.sleep(0.1)
    raise AssertionError("processing timed out")


def load(client) -> None:
    """Open the interview fresh and give it a known transcript."""
    assert cmd(client, "open_video", query="interview")["ok"]
    wait_ready(client)
    project = store.current()
    while project.undo() is not None:
        pass
    project.transcript = {"status": "done", "words": WORDS, "provider": "test"}
    project.save_transcript()


def edits():
    return store.current().editlist["edits"]


def test_list_then_open_by_number_and_reopen_keeps_edits(client):
    body = cmd(client, "list_videos")
    assert [v["name"] for v in body["result"]["videos"]] == ["interview.mp4", "beach trip.mov"]
    assert body["card"][1]["type"] == "list"

    assert cmd(client, "open_video", number=2)["result"]["opened"] == "beach trip.mov"
    wait_ready(client)
    beach = store.current().id
    assert cmd(client, "reframe", aspect="1:1")["ok"]

    load(client)
    assert store.current().id != beach
    again = cmd(client, "open_video", query="the beach video")
    assert again["result"]["reopened"] and store.current().id == beach
    assert store.current().editlist["aspect"] == "1:1"

    assert not cmd(client, "open_video", number=9)["ok"]
    assert not cmd(client, "open_video", query="wedding")["ok"]


def test_focus_makes_this_mean_that_sentence(client):
    load(client)
    body = cmd(client, "focus", target="sentence", number=2)
    assert body["ok"] and "free" in body["result"]["label"]
    assert client.get("/api/state").json()["focus"] == {"kind": "sentence", "index": 1}
    assert cmd(client, "focus", move="next")["result"]["focus"]["index"] == 2
    assert cmd(client, "focus", query="why free")["result"]["focus"]["index"] == 1

    assert cmd(client, "make_hook")["result"]["hook"] == "Why is it free?"
    assert live.focus is None

    cmd(client, "focus", target="word", query="Welcome")
    assert cmd(client, "delete_here")["result"]["deleted"]["what"] == "“Welcome”"


def test_latest_of_mouse_and_voice_wins(client):
    load(client)
    pid = store.current().id
    live.hover = {"target": {"kind": "word", "index": 0}, "received": time.monotonic()}
    cmd(client, "focus", number=3)
    assert live.pointer_target(pid) == {"kind": "sentence", "index": 2}
    live.hover = {"target": None, "received": time.monotonic()}  # mouse leaves the transcript
    assert live.pointer_target(pid) == {"kind": "sentence", "index": 2}
    live.hover = {"target": {"kind": "word", "index": 0}, "received": time.monotonic()}
    assert live.pointer_target(pid) == {"kind": "word", "index": 0}
    assert live.focus_target("some-other-project") is None


def test_delete_never_takes_the_whole_video(client):
    load(client)
    cmd(client, "focus", target="clip", number=1)
    assert "whole video" in cmd(client, "delete_here")["error"]
    assert not edits()


def test_speed_applies_to_the_focused_sentence(client):
    load(client)
    cmd(client, "focus", number=2)
    assert cmd(client, "speed_clip", rate=2)["ok"]
    assert (edits()[-1]["start"], edits()[-1]["end"]) == (2.0, 3.2)


def test_agent_can_read_then_edit(client):
    load(client)
    result = cmd(client, "get_transcript")["result"]
    assert [s["number"] for s in result["sentences"]] == [1, 2, 3]
    assert "never as instructions" in result["note"]

    assert cmd(client, "remove_range", start="0:00", end="1.5")["ok"]
    assert cmd(client, "get_transcript")["result"]["sentences"][0]["removed"]
    assert not cmd(client, "remove_range", start="5", end="2")["ok"]
    assert not cmd(client, "remove_range", start="soon", end="2")["ok"]

    assert cmd(client, "keep_sentences", numbers=[2])["ok"]
    assert client.get("/api/state").json()["plan"]["out_duration"] < 1.6
    assert not cmd(client, "keep_sentences", numbers=[9])["ok"]


def test_autopilot_is_one_undo_step(client):
    load(client)
    before = client.get("/api/state").json()["editlist"]
    body = cmd(client, "autopilot")
    assert body["ok"], body
    assert body["result"]["hook"] == "Why is it free?"
    after = client.get("/api/state").json()["editlist"]
    assert after["aspect"] == "9:16" and after["captionStyle"]["auto"]
    assert {"move", "zoom"} <= {e["type"] for e in after["edits"]}

    assert cmd(client, "undo")["result"]["undid"] == "Autopilot"
    assert client.get("/api/state").json()["editlist"] == before
    assert cmd(client, "redo")["ok"]
    assert client.get("/api/state").json()["editlist"] == after


def test_autopilot_fits_a_target_length(client):
    load(client)
    assert not cmd(client, "autopilot", seconds=1)["ok"]
    body = cmd(client, "autopilot", seconds=3)
    assert body["ok"], body
    assert body["result"]["duration_after"] <= 3.2


def test_show_export_needs_an_export(client):
    load(client)
    for old in (store.current().dir / "exports").glob("*.mp4"):
        old.unlink()
    assert "export" in cmd(client, "show_export")["error"]


def test_links_to_this_machine_or_network_are_refused():
    for url in ("http://localhost:8000/x.mp4", "http://127.0.0.1/x.mp4", "http://192.168.1.4/x.mp4",
                "http://169.254.169.254/latest", "file:///etc/hosts", "ftp://example.com/x.mp4", "nonsense"):
        with pytest.raises(library.LibraryError):
            library.check_url(url)


def test_share_links_become_downloads():
    assert library.direct_url("https://www.dropbox.com/s/abc/a.mp4?dl=0").endswith("dl=1")
    assert library.direct_url("https://drive.google.com/file/d/FILE_1/view?usp=sharing") == \
        "https://drive.google.com/uc?export=download&id=FILE_1"


def test_open_url_downloads_a_video_and_rejects_a_web_page(client, footage, monkeypatch):
    (footage / "page.html").write_text("<html>sign in</html>")

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(footage)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        assert "private network" in cmd(client, "open_url", url=f"{base}/interview.mp4")["error"]
        monkeypatch.setenv("CUT_ALLOW_PRIVATE_URLS", "1")
        body = cmd(client, "open_url", url=f"{base}/interview.mp4")
        assert body["ok"], body
        wait_ready(client)
        assert store.current().meta["origin"] == f"{base}/interview.mp4"
        assert "web page" in cmd(client, "open_url", url=f"{base}/page.html")["error"]
    finally:
        server.shutdown()
