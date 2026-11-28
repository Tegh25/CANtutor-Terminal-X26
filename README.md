# Cut!

**Edit video by talking like a director.** Press play, hold your VoiceOS key (`fn` on Mac by default), and say “Cut.” “Zoom here.” “Remove the dead air.” “Make this the hook.” “Export for TikTok.”

Cut! is a web app plus a [VoiceOS](https://docs.voiceos.com/integrations) integration. VoiceOS is how you talk to it; the web app is the monitor; the backend owns the edit and renders the final video with ffmpeg. Product spec: [Cut_Video_Editor_Product_Spec.md](Cut_Video_Editor_Product_Spec.md).

```
You: hold VoiceOS key + speak
   │
   ▼
VoiceOS ──transcript hook (instant “cut / zoom / slow-mo / undo”)──┐
   │   └─fast intents / Agent Mode → MCP tools ───────────────────┤
   ▼                                                              ▼
voiceos-integration/ (MCP server, stdio)  ──HTTP──►  backend/ (FastAPI)  ◄──WebSocket──►  web/ (Next.js)
   glance cards, confirmations, export reminder          edit list, undo, transcript,        live preview, transcript,
                                                         silence detection, ffmpeg export    timeline, playhead + pointer
```

## Repo layout

| Folder | What it is |
|---|---|
| [`web/`](web) | Next.js: the landing page (`/`) and the studio (`/studio`) — preview player driven by the edit list (no re-render per edit), word-level transcript, timeline, director's log, onboarding coach, type-instead command bar. Streams the playhead and what your mouse points at. |
| [`backend/`](backend) | FastAPI: projects, edit list + undo/redo, transcription (Backboard → OpenAI → local faster-whisper → none), silence detection, semantic commands, style learning, ffmpeg export. |
| [`voiceos-integration/`](voiceos-integration) | The VoiceOS integration folder: `voiceos.integration.json` manifest + MCP server (`bun server.ts`), hooks, fast intents, reminders, `verify.ts`, `validate.ts`. |
| [`scripts/`](scripts) | `dev.sh` (start everything), `make_sample.sh` (generate a test clip with real speech using macOS `say`). |

## Quick start

Requirements: macOS or Windows, `ffmpeg`, Python 3.11+, Node 20+, [Bun](https://bun.sh), and the VoiceOS desktop app.

```bash
# 1. Configure (optional keys — see "Transcription" below)
cp backend/.env.example backend/.env

# 2. Start backend (:8000) + web app (:3000)
scripts/dev.sh                                              # macOS / Linux
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1    # Windows

# 3. Open the site, then the studio, and drop in a clip — or click "Try a sample clip"
open http://localhost:3000          # landing page
open http://localhost:3000/studio   # the editor
```

Then connect VoiceOS ([step by step below](#connect-voiceos)), press play (or say **“Action”**), hold your VoiceOS push-to-talk key, and direct.

> No VoiceOS handy? Type what you would say into the studio's command bar (press `/` to focus it), or click a suggestion chip.

## Connect VoiceOS

Cut! only works by voice once VoiceOS has loaded **this repo's** `voiceos-integration/` folder. Follow these steps in order; the checks at the end tell you whether it's really connected.

**Before you start**

1. The backend (`:8000`) and web app (`:3000`) are running (`scripts/dev.sh` or `scripts\dev.ps1`) and `http://localhost:8000/api/health` answers `{"ok":true,…}`.
2. `cd voiceos-integration && bun install && bun connect.ts` — checks the manifest, packages, backend and web app, and prints the install path. (On Windows its ffmpeg line can say ✗ even when the backend found its own copy; trust `/api/health` and an actual import instead.)
3. **No other "cut" integration is installed or enabled.** In particular, delete anything built with VoiceOS's *Integration Studio* (e.g. a generated "CANtutor Editor"). It has its own `cut_segment` tool that answers "Action completed" without ever touching the Cut! backend, so VoiceOS *looks* like it is running your commands while the UI never changes. See [Troubleshooting](#voiceos-troubleshooting).

**Install**

1. In VoiceOS open **Apps → Custom → Install from folder** (VoiceOS 0.1.43). The VoiceOS docs say *Settings → Agent Mode → Integrations*; in the app that menu doesn't have it.
2. Pick the `voiceos-integration/` folder (the one containing `voiceos.integration.json`), review the consent sheet (network to localhost, background, notify, transcript access) and approve.
3. Open the integration's page and confirm it is **On**. Its tool list should show Cut! tools (`cut_here`, `zoom_here`, `open_video`, `autopilot`, …), not `cut_segment` / `inspect_timeline`.
4. After *any* change to the manifest or `server.ts`, press **Reload** on the integration. Tools update on the next turn.
5. Open the editor at `http://localhost:3000/studio`, load a clip and press play, put the browser in front, then use your VoiceOS push-to-talk key (default `fn` on Mac; whatever you set on Windows, e.g. Ctrl+Alt) in **Agent Mode** and say “Pause”, then “Cut.” Plain dictation only types text and never reaches integrations.

**Check it's connected**

| Check | Good result |
|---|---|
| `curl http://localhost:8000/api/health` | `"editor_connected": true` once the studio tab is open |
| VoiceOS log (`%APPDATA%\VoiceOS\logs\main.log` on Windows; search it for `custom MCP tool`) | `Executing custom MCP tool: <id>/cut_here` — not `…/cut_segment` |
| `cd voiceos-integration && bun verify.ts` | All checks passed (add `--live` against the running backend) |
| The studio's director's log | A line appears for each command you say |

**Notes that save time**

- *Don't use the SDK commands from the VoiceOS docs.* `bunx @voiceos/integration-sdk …` returns 404 on npm; the SDK isn't published. This repo's `validate.ts` / `verify.ts` replace it, and nothing on the docs' "Build with code" page installs a folder from the command line.
- *Moved or copied folder.* The integration finds the backend relative to itself. If VoiceOS runs a copy from somewhere else, set **Configure → Cut! project folder** to this repo's path.
- *Last resort if there's no install button in your VoiceOS build:* copy `voiceos-integration/` (without `node_modules`) over an existing custom integration's folder in `%APPDATA%\VoiceOS\custom-mcps\<name>\`, keep that folder's `run.cmd` / `run.sh`, keep its manifest `id` and `"runtime": {"command": "/bin/zsh", "args": ["run.sh"]}`, run `bun install` there, then press **Reload**. Back the folder up first, and never hand-edit VoiceOS's `config.json`.

### VoiceOS troubleshooting

| Symptom | Cause and fix |
|---|---|
| VoiceOS says it ran “cut”/“action”, but nothing changes in the studio | Wrong integration is running (a generated stand-in), or the studio tab isn't open and playing. Check the log line above, remove the stand-in, keep the studio tab open. |
| “Action” works but “Cut” doesn't | “Action” is VoiceOS's own playback control. Cut!'s tools only run once this integration is installed, on, and reloaded. |
| “Open the Cut! editor in your browser and press play first.” | The backend is up but no studio tab is connected. Open `/studio` and press play. |
| Fast commands (“cut”, “undo”) are slow or go through the agent | The transcript hook didn't fire. It has no `apps` filter on purpose (see Notes), so check the integration is On, Reloaded, and Transcript access is enabled on its page. |
| Integration fails to start | `bun` / `bun install` problem. Run `bun server.ts` in `voiceos-integration/` and read the error, or `bun verify.ts`. |
| Backboard transcript has no word timing | See [Transcription](#transcription-footage-only-commands-come-from-voiceos); local whisper is the precise fallback. |

## What you can say

| You say | What happens |
|---|---|
| “Action” · “Pause” · “From the top” | Playback, hands-free |
| “Cut.” | Split at this moment, snapped to the gap between words |
| “Zoom here.” · “Slow-mo this.” · “Speed this up.” | Punch-in zoom · 0.5× · speed the clip you point at |
| “Caption *bro what* here.” · “Bigger.” · “Make this red.” | Pop-up caption · edit the caption you point at |
| “Delete this part.” | Remove the sentence playing, or what you point at (word, clip) |
| “Earlier.” · “Later.” | Nudge the last edit if it landed off the beat |
| “Mark this.” · “Bad take.” | Markers |
| “Remove the dead air and filler words.” | Strip fillers + long pauses (confirmation card) |
| “Find where I talk about the price.” | Jump there |
| “Make this the hook.” | Move the sentence you point at to the start (confirmation card) |
| “TikTok captions, yellow on punchlines.” | Word-by-word captions with highlighted punchlines |
| “Make it vertical.” | 9:16 (also 1:1, 16:9) |
| “Save my style.” · “Do my usual.” | Style memory |
| “Undo.” · “Redo.” · “How long is it now?” | History · status card with the current frame |
| “Export for TikTok.” | Background render → done reminder with **Show in Finder** / **Play it** |

## VoiceOS runs the studio

VoiceOS is the orchestrator: its agent can start the app, find footage, read the video and plan edits.

| You say | Tool | What happens |
|---|---|---|
| “Open Cut.” · “Shut Cut down.” | `studio` | Starts the backend and web app on this Mac and opens the studio (a busy port 3000 moves to 3100) |
| “Show my videos.” | `list_videos` | Numbered picker: Movies, Downloads, Desktop, `samples/`, iCloud Drive and other synced cloud folders |
| “Open number two.” · “Open the interview clip.” | `open_video` | Loads it; reopening keeps earlier edits |
| “Edit this link: …” | `open_url` | Downloads a direct, Dropbox or Google Drive link (confirmation card; no YouTube) |
| “What do I say in this video?” · “Cut the boring parts.” | `get_transcript` → `keep_sentences` | The agent reads numbered sentences, then trims (confirmation card) |
| “Remove the intro.” | `remove_range` | Start and end times, editable on the card |
| “Select sentence three.” · “Next sentence.” · “Point at the word free.” | `focus` | Spotlight in the editor; “this” now means it |
| “Edit this for me.” · “Give me a 30 second short.” | `autopilot` | Dead air out, best line first with a punch-in, captions, 9:16. One undo reverts it all |
| “Show me the export.” | `show_export` | Reveals or plays the latest render |

**Pointing.** VoiceOS gives integrations no cursor or screen context, so Cut! tracks it: the mouse over the transcript, timeline or captions, and the voice focus. Whichever pointed last wins.

**Connect and check:** `cd voiceos-integration && bun connect.ts` (add `--reveal` to show the folder in Finder). It also prints a config for other MCP clients.

**Settings** (VoiceOS → Configure): backend URL, project folder (only if the integration folder was moved), editor address. `CUT_LIBRARY_DIRS` in `backend/.env` replaces the folders that are searched. Logs for processes started by voice are in `~/.cut-studio/`.

**Safety.** Voice can only open videos found in those folders. Links must be public http(s) addresses. Video names, and the open video's transcript, are shared with VoiceOS's agent.

## Design

Brand: **Cut!** — a pocket film crew for short-form creators. Cartoon "sticker" system (ink outlines, hard offset shadows, clapperboard yellow on warm paper), display type Bricolage Grotesque, body DM Sans. The mascot **Clappy** is a living clapperboard (`web/components/brand/Mascot.tsx`) that talks, thinks, cheers and snaps shut when you say "Cut." Celebrations (`web/lib/confetti.ts`, no dependencies): confetti on your first cut and big cleanups, fireworks on export. All motion respects `prefers-reduced-motion`.

## How the hard parts work

**The “here” problem.** A spoken command reaches the backend ~1 s after you meant it. Short commands are caught by the VoiceOS **`transcript` hook**, which runs before the agent and knows `audioDurationMs`; the backend subtracts that (plus a small overhead) from the live playhead and **snaps to the nearest gap between words** (±0.6 s). Commands that go through the agent use a configurable latency (⚙ in the editor, default 1200 ms). “Earlier” / “later” fixes the rest.

**Instant preview.** The edit list (in source time) compiles to a *plan*: ordered source pieces, each with a rate and zoom, plus caption events in output time. The browser plays the plan directly — seeking across cuts and the hook, `playbackRate` for slow-mo, CSS transforms for zoom, HTML captions. ffmpeg only runs on export, from the same plan, so what you see is what you export.

**Export.** One ffmpeg filter graph: trim → crop (aspect + zoom) → scale → retime per piece → concat; captions are rendered with Pillow as transparent PNGs and overlaid (works with stock Homebrew ffmpeg, no libass needed).

**Point-and-speak.** The editor sends what the mouse is over (word, caption, clip) over the WebSocket; “this” resolves to it.

## Transcription (footage only; commands come from VoiceOS)

`CUT_TRANSCRIBER=auto` tries, in order:

1. **Backboard.io** (`BACKBOARD_API_KEY`) — spec default; also used for semantic commands and style memory. Word timestamps come back in `voice_records.stt.provider_output.openai.words` only when the options are nested under `voice.stt.provider_options.openai` (`response_format: verbose_json`, `timestamp_granularities: ["word"]`); punctuation is copied back from the transcript.
2. **OpenAI Whisper** directly (`OPENAI_API_KEY`) — note: if this variable is set in your shell, `auto` will use it.
3. **Local faster-whisper** — offline: `backend/.venv/bin/pip install -r backend/requirements-local.txt` (downloads the `base.en` model on first use).
4. **None** — Cut! still works: cuts snap to pauses and dead air is cut from silence detection; word features are disabled.

A provider that answers without word timestamps is skipped for the next one; if only plain text comes back, Cut! spreads it over the detected speech (`provider: backboard~`) so fillers, find and captions still work approximately. Word timings are then refined against the audio's silences (fixes Whisper's stretched/zero-length word glitches).

Semantic commands (“find…”, punchlines) use Backboard → OpenAI → a keyword/heuristic fallback, so they never hard-fail.

## Tests

```bash
cd backend && .venv/bin/python -m pytest -q          # timeline math, transcription fallbacks, import→edit→export (real ffmpeg)
cd voiceos-integration && bun test && bun verify.ts   # fast-path parser; MCP smoke test vs mock backend
cd voiceos-integration && bun verify.ts --live        # same, against the running backend with a clip loaded
cd voiceos-integration && bun validate.ts             # manifest rules from the VoiceOS manifest reference
cd web && npx tsc --noEmit && npx next build
```

## Platform notes

- **macOS** is the primary target (VoiceOS's integration docs describe the Mac notch). Everything above is tested there.
- **Windows:** use `scripts\dev.ps1`. If ffmpeg isn't on PATH, `pip install static-ffmpeg` (the backend finds it automatically) or set `FFMPEG` / `FFPROBE` in `backend/.env`. Export buttons use Explorer instead of Finder. `make_sample.sh` is macOS-only (it uses `say`).
- `tools/list` returns 23 tools: the 21 manifest tools plus the two hidden `voiceos_hook_*` hook tools.

## Security and abuse protection

The backend spends your Backboard credits, writes to disk and runs ffmpeg, so it treats every caller as untrusted. Code: `backend/cut/guard.py`, tests: `backend/tests/test_guard.py`.

| Layer | What it does |
| --- | --- |
| Host + Origin allow-list | Other websites and DNS rebinding can't reach the API (HTTP or WebSocket). |
| Rate limits | Per client, per minute: 600 requests, and 12 for uploads / imports / exports / URL downloads. Over the limit gets `429`. |
| Size caps | 500 MB per upload, 256 KB for any other body, counted as bytes arrive so chunked requests can't dodge it. Uploads are streamed to disk. |
| Import only from library folders | `/api/import` opens files only from Movies, Videos, Downloads, Desktop and `samples/` (override with `CUT_LIBRARY_DIRS`). |
| Spend caps | Paid transcription: 10 calls/hour, 120 min/day, 30 min per clip. Model calls: 120/hour. Memory writes: 60/hour. Past a cap Cut! falls back to local whisper / keyword search instead of failing. |
| Bounded work | At most 2 clips process at once and 6 wait; more gets `429`. Low disk space gets `507`. WebSockets: 8 at once, 8 KB per message. |
| API token | Optional locally, **required** to expose the API (see below). |
| Hygiene | API docs (`/docs`, `/openapi.json`) are off, keys and the token are scrubbed from errors and logs sent to the UI, `nosniff` and `no-store` headers. |

All numbers are env vars; see the bottom of `backend/.env.example`.

**Exposing the API** (tunnel, LAN, deploy): set `CUT_API_TOKEN` (16+ characters) in `backend/.env`, then add the hostnames to `CUT_ALLOWED_HOSTS` and the editor's origin to `CUT_CORS_ORIGINS`. The backend refuses to start with remote hosts and no token. Give the token to the web app as `NEXT_PUBLIC_CUT_API_TOKEN` in `web/.env.local`, and to VoiceOS in the integration's Configure screen (**Cut! API token**). Wrong tokens lock a client out for a minute.

Limits to know about:

- `NEXT_PUBLIC_*` values are readable in the browser, so a token in a public website protects nothing. A public deployment needs real user login in front of the API; the token suits a private setup (your own browser, a tunnel).
- The token travels in the URL for `<video>` and WebSocket requests (browsers can't set headers there), so it can show up in access logs. Use HTTPS and rotate it if logs are shared.
- Spend caps and rate limits live in memory and reset when the backend restarts. Set a spending limit in the Backboard dashboard as the real backstop.

## Notes

- The official `@voiceos/integration-sdk` package isn't on the public npm registry, so the server speaks the documented wire protocol directly (`_voiceos_glance` cards, `voiceos_hook_*` tools with `payload_json`, `voiceos/reminders/trigger` + `voiceos/reminders/action`). If you have the SDK CLI, also run `bunx @voiceos/integration-sdk validate voiceos.integration.json`.
- The integration only acts on editing commands while a browser is frontmost. That check lives in the hook code (`isBrowserInFront` in `voiceos-integration/lib/fastpath.ts`), not in the manifest's `apps` list, because that list takes macOS bundle ids that never match on Windows (VoiceOS reports apps there as e.g. `brave`, `chrome.exe`). The manifest summary says so.
- The backend only answers requests addressed to localhost, and from browsers only the editor on port 3000. Running the web app elsewhere? Set `CUT_CORS_ORIGINS` in `backend/.env`. Imports and uploads accept video files only.
- Video stays on your machine; only extracted audio (transcription) and transcript text (semantic commands) leave it, and only to the provider you configure.

Built for **Terminal X26** — *“Build a web app that integrates VoiceOS.”* MIT license.
