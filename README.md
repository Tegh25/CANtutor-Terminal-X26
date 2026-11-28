# Cut!

**Edit video by talking like a director.** Press play, hold `fn`, and say “Cut.” “Zoom here.” “Remove the dead air.” “Make this the hook.” “Export for TikTok.”

Cut! is a web app plus a [VoiceOS](https://docs.voiceos.com/integrations) integration. VoiceOS is how you talk to it; the web app is the monitor; the backend owns the edit and renders the final video with ffmpeg. Product spec: [Cut_Video_Editor_Product_Spec.md](Cut_Video_Editor_Product_Spec.md).

```
You: hold fn + speak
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

**Connect VoiceOS:** Settings → Agent Mode → Integrations → **Install from folder** → pick `voiceos-integration/`. Approve the permissions (network to localhost, background, notify, transcript access). After editing the manifest or server, press **Reload** on the integration.

Then: press play (or say **“Action”**), hold `fn`, and direct.

> No VoiceOS handy? Type what you would say into the studio's command bar (press `/` to focus it), or click a suggestion chip.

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

## Notes

- The official `@voiceos/integration-sdk` package isn't on the public npm registry, so the server speaks the documented wire protocol directly (`_voiceos_glance` cards, `voiceos_hook_*` tools with `payload_json`, `voiceos/reminders/trigger` + `voiceos/reminders/action`). If you have the SDK CLI, also run `bunx @voiceos/integration-sdk validate voiceos.integration.json`.
- The integration only listens for editing commands while a browser is frontmost (hook `apps` filter), and the manifest summary says so.
- The backend only answers requests addressed to localhost, and from browsers only the editor on port 3000. Running the web app elsewhere? Set `CUT_CORS_ORIGINS` in `backend/.env`. Imports and uploads accept video files only.
- Video stays on your machine; only extracted audio (transcription) and transcript text (semantic commands) leave it, and only to the provider you configure.

Built for **Terminal X26** — *“Build a web app that integrates VoiceOS.”* MIT license.
