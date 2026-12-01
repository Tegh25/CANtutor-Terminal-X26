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
                        # A tone while WORDS are spoken, silence in the pauses between them.
                        "-f", "lavfi", "-i", "aevalsrc=exprs=0.3*sin(2*PI*330*t)*(between(t\\,0.2\\,1.0)"
                        "+between(t\\,2.0\\,3.2)+between(t\\,4.6\\,5.8)):s=44100:d=6",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-c:a", "aac", "-shortest", str(folder / name)], check=True)
    os.utime(folder / "beach trip.mov", (time.time() - 3600, time.time() - 3600))
    (folder / "notes.txt").write_text("not a video")
    return folder


@pytest.fixture(autouse=True)
def isolate(footage, monkeypatch):
    monkeypatch.setenv("CUT_LIBRARY_DIRS", str(footage))
    # Never look in this computer's real Downloads or OneDrive (on Windows they're found without HOME).
    monkeypatch.setattr(library, "_downloads_folder", lambda: None)
    monkeypatch.delenv("OneDrive", raising=False)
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


# --------------------------------------------------------------------------- the big time savers

def test_punch_in_adds_key_point_zooms_once(client):
    load(client)
    body = cmd(client, "punch_in", count=2)
    assert body["ok"], body
    zooms = [e for e in edits() if e["type"] == "zoom" and e.get("reason") == "key point"]
    assert 1 <= len(zooms) <= 2
    assert cmd(client, "punch_in", count=2)["ok"]  # running it again replaces, never stacks
    assert len([e for e in edits() if e["type"] == "zoom" and e.get("reason") == "key point"]) == len(zooms)
    assert cmd(client, "undo")["ok"]


def test_write_post_uses_the_transcript(client):
    load(client)
    body = cmd(client, "write_post", platform="tiktok")
    assert body["ok"], body
    post = body["result"]["post"]
    assert "#fyp" in post and body["result"]["caption"]
    assert body["result"]["copy"] == post


def test_export_for_three_platforms_renders_once(client):
    load(client)
    body = cmd(client, "export", platform="TikTok, Reels and Shorts")
    assert body["ok"], body
    result = body["result"]
    assert result["platforms"] == ["tiktok", "reels", "shorts"]
    assert result["renders"] == 1
    names = [x["name"] for x in result["exports"]]
    assert [n.split("-")[1] for n in names] == ["tiktok", "reels", "shorts"]
    assert all(n.startswith("interview-") for n in names)
    assert all((store.current().dir / "exports" / n).exists() for n in names)
    assert not cmd(client, "export", platform="myspace")["ok"]


def test_make_short_from_the_latest_recording(client, monkeypatch):
    load(client)  # the interview gets a transcript; make the beach trip the newest file
    from cut import transcribe

    monkeypatch.setattr(transcribe, "transcribe", lambda audio, *_a, **_k: (WORDS, "test"))
    newest = next(p for p in library.scan() if p["name"].startswith("interview"))
    os.utime(newest["path"], (time.time(), time.time()))
    body = cmd(client, "make_short", video="latest", seconds=4, platform="tiktok")
    assert body["ok"], body
    result = body["result"]
    assert result["video"].startswith("interview")
    assert result["duration_after"] <= 4.3
    assert result["exports"][0]["platform"] == "tiktok"
    assert {"remove_fillers", "make_hook", "export"} <= set(result["breakdown"])
    assert "saved" not in body  # no modeled "time saved" claims, only what was measured
    assert body["took"] >= 0


def test_commands_report_measured_time_not_estimates(client):
    load(client)
    clean = client.post("/api/cmd/remove_fillers", json={"args": {}}).json()
    assert clean["ok"] and isinstance(clean["took"], float)
    state = client.get("/api/state").json()
    assert "time_saved" not in state
    assert state["history"]["labels"][-1] == "Remove pauses and filler words"


def test_context_line_for_the_agent(client):
    load(client)
    text = client.get("/api/context").json()["context"]
    assert "interview" in text and "Cut!" in text


# --------------------------------------------------------------------------- exact times are absolute

def test_cut_at_a_named_time_ignores_where_the_video_is(client):
    load(client)
    live.playhead = {"src": 2.0, "out": 2.0, "playing": True, "received": time.monotonic()}
    body = cmd(client, "cut_here", at="4")
    assert body["ok"], body
    assert body["result"]["cut_at"] == 4.0  # not 2 + 4
    assert any(e["type"] == "split" and abs(e["at"] - 4.0) < 1e-6 for e in edits())


def test_named_times_follow_the_edited_timeline(client):
    load(client)
    assert cmd(client, "remove_range", start="0", end="1.5")["ok"]  # the edit now starts 1.5 s into the original
    body = cmd(client, "zoom_here", at="2")
    assert body["ok"], body
    zoom = next(e for e in edits() if e["type"] == "zoom")
    assert abs(zoom["at"] - 3.5) < 0.05  # 2 s into the edit = 3.5 s into the original
    assert body["result"]["zoom_at"] == 2.0
    assert "only" in cmd(client, "cut_here", at="1:00")["error"]


def test_a_named_time_inside_a_word_moves_to_its_edge(client):
    load(client)
    body = cmd(client, "cut_here", at="2.55")  # inside "it" (2.5–2.6)
    assert body["ok"] and body["result"]["snapped_to"] == "word edge"


def test_seek_is_absolute(client):
    load(client)
    live.clients = 1
    live.playhead = {"src": 2.0, "out": 2.0, "playing": False, "received": time.monotonic()}
    body = client.post("/api/cmd/seek", json={"args": {"time": "4 seconds"}}).json()
    assert body["ok"], body
    assert body["result"]["time"] == 4.0 and live.playhead["out"] == 4.0
    assert "only" in cmd(client, "seek", time="10:00")["error"]
    assert cmd(client, "seek", time="the start")["result"]["time"] == 0.0
    live.clients = 0


# --------------------------------------------------------------------------- plain words (/api/say)

DEMO = "Clean up my latest recording, remove the pauses and filler words, add captions and export it."


def test_demo_sentence_runs_as_one_undo_step_and_exports_a_verified_file(client):
    load(client)
    project = store.current()
    pointer_before = project.history()["pointer"]
    body = client.post("/api/say", json={"text": DEMO, "source": "typed"}).json()
    assert body["ok"], body
    states = [s["state"] for s in body["job"]["steps"]]
    assert states == ["done", "done", "done", "done"], body["job"]
    project = store.current()
    history = project.history()
    assert history["pointer"] == pointer_before + 1  # one undo step for the whole request
    assert history["labels"][history["pointer"]] == "Remove pauses and filler words + Add captions"
    assert project.editlist["captionStyle"]["auto"] is True
    exports = body["result"]["exports"]
    assert exports and exports[0]["platform"] == "original"
    v = exports[0]["verified"]
    assert v["video"] == "h264" and v["audio"] == "aac"
    assert abs(v["duration"] - compute_out(project)) < 0.25
    assert v["width"] == 320 and v["height"] == 180  # original frame, not cropped to vertical
    assert cmd(client, "undo")["ok"]
    assert store.current().editlist["edits"] == [] and store.current().editlist["captionStyle"]["auto"] is False


def compute_out(project):
    from cut.timeline import compute_plan
    return compute_plan(project.editlist, project.words)["out_duration"]


def test_unclear_request_changes_nothing(client):
    load(client)
    before = store.current().history()
    r = client.post("/api/say", json={"text": "remove the pauses and add music"})
    assert r.status_code == 400
    body = r.json()
    assert "add music" in body["error"] and "haven't changed anything" in body["error"]
    assert store.current().history() == before


def test_a_failing_step_rolls_back_the_whole_request(client):
    load(client)
    project = store.current()
    project.transcript = {"status": "failed", "words": [], "provider": None}
    before = project.history()
    r = client.post("/api/say", json={"text": "remove the pauses and add captions"})
    assert r.status_code == 400
    assert "rolled back" in r.json()["error"]
    assert store.current().history()["pointer"] == before["pointer"]
    assert store.current().editlist["edits"] == []


def test_relax_keeps_more_of_the_pauses(client):
    load(client)
    tight = client.post("/api/say", json={"text": "remove the long pauses"}).json()
    assert tight["ok"], tight
    cut_tight = sum(e["end"] - e["start"] for e in store.current().editlist["edits"])
    relaxed = client.post("/api/say", json={"text": "make the cuts less aggressive"}).json()
    assert relaxed["ok"], relaxed
    cut_relaxed = sum(e["end"] - e["start"] for e in store.current().editlist["edits"])
    assert cut_relaxed < cut_tight
    assert store.current().editlist["cleanup"]["pace"] == 1.4


def test_remove_part_by_what_was_said(client):
    load(client)
    body = client.post("/api/say", json={"text": "remove the part where I say thanks for watching"}).json()
    assert body["ok"], body
    cut = store.current().editlist["edits"][-1]
    assert cut["reason"] == "deleted" and cut["start"] < 4.6 < 5.8 <= cut["end"]


def test_single_command_through_say_reports_what_was_heard(client):
    load(client)
    body = client.post("/api/say", json={"text": "Make it vertical"}).json()
    assert body["ok"] and body["heard"] == "Make it vertical"
    assert store.current().editlist["aspect"] == "9:16"


def test_history_restore_jumps_to_any_step(client):
    load(client)
    assert cmd(client, "reframe", aspect="1:1")["ok"]
    assert cmd(client, "reframe", aspect="9:16")["ok"]
    body = cmd(client, "restore", step=0)
    assert body["ok"] and store.current().editlist["aspect"] == "source"
    assert cmd(client, "redo")["ok"] and store.current().editlist["aspect"] == "1:1"


def test_mic_recording_is_transcribed_locally_then_run(client, monkeypatch):
    load(client)
    from cut import transcribe
    monkeypatch.setattr(transcribe, "transcribe_command", lambda path: ("Make it square.", 0.4, 1.6))
    r = client.post("/api/voice", files={"file": ("cmd.webm", b"fake-audio", "audio/webm")},
                    data={"stopped_at": str(time.time() * 1000)})
    body = r.json()
    assert body["ok"], body
    assert body["heard"] == "Make it square." and store.current().editlist["aspect"] == "1:1"
    assert not list((main.config.DATA_DIR / "_voice").glob("*"))  # the recording isn't kept


def test_silent_mic_recording_does_nothing(client, monkeypatch):
    load(client)
    from cut import transcribe
    monkeypatch.setattr(transcribe, "transcribe_command", lambda path: ("", 0.0, 1.0))
    r = client.post("/api/voice", files={"file": ("cmd.webm", b"x", "audio/webm")})
    assert r.status_code == 400 and "didn't hear" in r.json()["error"]


def test_export_check_rejects_a_wrong_file(tmp_path):
    from cut import media
    path = tmp_path / "short.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=2",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path)], check=True)
    with pytest.raises(media.MediaError, match="audio track missing"):
        media.verify_export(path, 2.0, True, 320, 180)
    with pytest.raises(media.MediaError, match="length"):
        media.verify_export(path, 5.0, False, 320, 180)
    assert media.verify_export(path, 2.0, False, 320, 180)["video"] == "h264"


def test_repeating_a_request_does_not_add_an_empty_history_step(client):
    load(client)
    assert client.post("/api/say", json={"text": "remove the pauses and add captions"}).json()["ok"]
    pointer = store.current().history()["pointer"]
    assert client.post("/api/say", json={"text": "remove the pauses and add captions"}).json()["ok"]
    assert store.current().history()["pointer"] == pointer


def test_not_found_part_is_echoed_back_in_the_second_person(client):
    load(client)
    r = client.post("/api/say", json={"text": "Remove the part where I introduce myself"}).json()
    assert not r["ok"] and "where you introduce yourself" in r["error"]


def test_yellow_captions_keep_a_visible_highlight(client):
    load(client)
    assert client.post("/api/say", json={"text": "add captions and make them yellow"}).json()["ok"]
    cs = store.current().editlist["captionStyle"]
    assert cs["color"].upper() == "#FFD400" and cs["highlight"].upper() == "#FFFFFF"


def test_latest_recording_means_your_own_newest_take_not_a_download(monkeypatch):
    now = time.time()
    meeting = {"name": "Team sync-Meeting Recording.mp4", "where": "Downloads", "modified": now, "path": "/d/m.mp4"}
    take = {"name": "take 3.mp4", "where": "Videos", "modified": now - 600, "path": "/v/t.mp4"}
    upload = {"name": "CutFootageRaw.mp4", "where": "Cut!", "project": "p1", "modified": now - 60}
    monkeypatch.setattr(library, "scan", lambda: [meeting, take])
    monkeypatch.setattr(library, "uploads", lambda: [upload])
    assert library.latest() is upload  # dropped into the studio a minute ago
    monkeypatch.setattr(library, "uploads", lambda: [])
    assert library.latest() is take  # a newer download doesn't count as "my recording"
    monkeypatch.setattr(library, "scan", lambda: [meeting])
    assert library.latest() is meeting  # unless it's all there is
    # "recording" is a generic word, not a name: it must not pick files called "...Recording".
    assert library.search("my latest recording", [take, meeting]) == [take, meeting]

    opened = []
    monkeypatch.setattr(library, "scan", lambda: [meeting, take])
    monkeypatch.setattr(library, "uploads", lambda: [upload])
    monkeypatch.setattr(library, "open_choice", lambda v: opened.append(v) or (_FakeProject(v["name"]), True))
    out = orchestrate.open_video(None, {"query": "my latest recording"}, {})
    assert opened == [upload] and out["message"] == "Opened CutFootageRaw.mp4"


class _FakeProject:
    def __init__(self, name):
        self.meta = {"filename": name, "status": "ready"}


def test_a_clip_transcribed_by_an_older_cut_is_transcribed_again_with_exact_audio(client, monkeypatch):
    load(client)
    from cut import transcribe

    project = store.current()
    (project.dir / "audio.wav").unlink(missing_ok=True)
    project.transcript = {"status": "done", "words": WORDS, "provider": "local"}  # no version: older Cut!
    project.save_transcript()
    heard = []
    monkeypatch.setattr(transcribe, "transcribe", lambda audio, *_a, **_k: heard.append(audio) or (WORDS, "local"))
    monkeypatch.setattr(main.config, "TRANSCRIBER", "local")
    assert main.refresh_transcript(project)
    end = time.time() + 20
    while project.transcript.get("version") != transcribe.VERSION and time.time() < end:
        time.sleep(0.05)
    assert project.transcript["version"] == transcribe.VERSION
    assert heard and heard[0].name == "audio.wav" and heard[0].exists()  # sample-exact, not MP3
    assert not main.refresh_transcript(project)  # up to date now


# --------------------------------------------------------------------------- where "latest" looks

def _video(path: Path, age_s: float, size: int = 2048) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\0" * size)
    t = time.time() - age_s
    os.utime(path, (t, t))
    return path


def test_latest_downloaded_video_is_the_newest_finished_file_in_downloads(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    downloads = tmp_path / "Downloads"
    # Made oldest first: on Windows "arrived" is the creation time, which is now for all of them.
    _video(downloads / "old take.mp4", 3600)
    _video(downloads / "nested" / "older.mp4", 600)
    _video(downloads / "raw recording.mov", 120)
    _video(downloads / "still downloading.mp4", 1)  # Firefox placeholder with a .part beside it
    (downloads / "still downloading.mp4.part").write_bytes(b"\0" * 10)
    _video(downloads / "empty.mp4", 0, size=0)
    (downloads / "notes.txt").write_text("not a video")
    _video(tmp_path / "Videos" / "newer but not a download.mp4", 5)
    newest = library.newest_in("Downloads")
    assert newest["name"] == "raw recording.mov" and newest["where"] == "Downloads"
    assert library.newest_in("Desktop") is None  # no such folder here
    # CUT_LIBRARY_DIRS (set by the fixture) doesn't hide a folder you name out loud.
    assert os.environ["CUT_LIBRARY_DIRS"] and library.folder_paths("Downloads") == [downloads]


def test_open_video_picks_from_the_folder_or_source_that_was_said(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    _video(tmp_path / "Downloads" / "demo raw.mp4", 30)
    _video(tmp_path / "Desktop" / "desk clip.mp4", 10)
    opened = []
    monkeypatch.setattr(library, "open_choice", lambda v: opened.append(v["name"]) or (_FakeProject(v["name"]), False))
    take = {"name": "take 3.mp4", "where": "Videos", "modified": time.time(), "path": "/v/t.mp4"}
    monkeypatch.setattr(library, "latest", lambda: take)
    monkeypatch.setattr(library, "latest_imported",
                        lambda: {"name": "dropped.mp4", "where": "Cut!", "project": "p9", "modified": 0})

    out = orchestrate.open_video(None, {"query": "latest", "source": "Downloads"}, {})
    assert opened[-1] == "demo raw.mp4" and out["message"] == "Opened demo raw.mp4 from Downloads"
    orchestrate.open_video(None, {"query": "my latest video from downloads"}, {})  # how the agent may ask
    assert opened[-1] == "demo raw.mp4"
    orchestrate.open_video(None, {"query": "the latest video on my desktop"}, {})
    assert opened[-1] == "desk clip.mp4"
    orchestrate.open_video(None, {"query": "latest", "source": "imports"}, {})
    assert opened[-1] == "dropped.mp4"
    orchestrate.open_video(None, {"query": "my latest recording"}, {})
    assert opened[-1] == "take 3.mp4"  # no folder said: your own newest recording
    out = orchestrate.open_video(_FakeProject("open now.mp4"), {"query": "latest", "source": "current"}, {})
    assert out["message"] == "Using open now.mp4" and opened[-1] == "take 3.mp4"
    with pytest.raises(orchestrate.CommandError, match="Documents folder"):
        orchestrate.open_video(None, {"query": "latest", "source": "Documents"}, {})
    with pytest.raises(orchestrate.CommandError, match="can't look in"):
        orchestrate.open_video(None, {"query": "latest", "source": "C:/Windows"}, {})


def test_the_demo_request_runs_as_one_acknowledged_job(client, footage, tmp_path, monkeypatch):
    """Open Cut, import the newest download, clean up, smooth, yellow captions: no export, one job."""
    import shutil

    from cut import transcribe

    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    (tmp_path / "Downloads").mkdir()
    shutil.copy(footage / "interview.mp4", tmp_path / "Downloads" / "demo raw take.mp4")
    monkeypatch.setattr(transcribe, "transcribe", lambda audio, *_a, **_k: (WORDS, "local"))
    text = ("Open Cut, import my latest video from Downloads, remove pauses and filler words, "
            "smooth the cuts and add yellow captions.")
    started = client.post("/api/say", json={"text": text, "source": "hook", "wait": False}).json()
    assert started["ok"] and started["job_id"]  # the job exists before anyone says "processing"
    assert started["plan"] == ["Open latest video from Downloads", "Remove pauses and filler words",
                               "Smooth the cuts", "Add captions (yellow highlight)"]
    end = time.time() + 90
    while time.time() < end:
        job = client.get(f"/api/jobs/{started['job_id']}").json()
        if job["job"]["state"] in ("done", "failed"):
            break
        time.sleep(0.2)
    assert job["job"]["state"] == "done", job
    assert job["job"]["video"] == "demo raw take.mp4"
    assert [s["state"] for s in job["job"]["steps"]] == ["done", "done", "done", "done"]
    assert "Export" not in " ".join(s["label"] for s in job["job"]["steps"])  # edit-only is complete
    el = store.current().editlist
    assert el["transitions"] == "smooth" and el["captionStyle"]["auto"] is True
    assert el["captionStyle"]["highlight"].upper() == "#FFD400"
    assert job["outcome"]["ok"] and job["outcome"]["message"].startswith("Done in")
    assert client.get("/api/jobs/nope").status_code == 404


def test_a_request_the_hook_cant_fully_do_is_refused_without_changing_anything(client):
    load(client)
    before = store.current().editlist
    res = client.post("/api/say", json={"text": "Open Cut, remove the pauses and add background music",
                                        "source": "hook", "wait": False})
    assert res.status_code == 400 and res.json()["unknown"] == ["add background music"]
    assert store.current().editlist == before


def test_a_copied_or_downloaded_file_counts_from_when_it_arrived():
    class Stat:  # Windows: a copy keeps its old "modified" time; its creation time is the arrival
        st_mtime = 1000.0
        st_birthtime = 5000.0
        st_ctime = 5000.0
    assert library.arrived(Stat()) == 5000.0
    Stat.st_birthtime = 10.0  # edited after it arrived: the later of the two
    assert library.arrived(Stat()) == 1000.0
