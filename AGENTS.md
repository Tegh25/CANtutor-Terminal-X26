# Cut! — notes for coding agents (repo root)

Cut! is three programs that must all be running for voice to work:

```
VoiceOS ──MCP stdio──► voiceos-integration/ ──HTTP──► backend/ (FastAPI :8000) ◄──WebSocket──► web/ (Next.js :3000, /studio)
```

Folder-specific rules live next to the code: [`voiceos-integration/AGENTS.md`](voiceos-integration/AGENTS.md) (manifest, tools, hooks, cards). Setup, commands and troubleshooting for humans are in [README.md](README.md#connect-voiceos). This file is the short version of what has already gone wrong, so you don't repeat it.

## Getting VoiceOS to run *this* integration

1. Start the backend and web app first (`scripts/dev.sh`, or `powershell -ExecutionPolicy Bypass -File scripts\dev.ps1` on Windows). `GET http://localhost:8000/api/health` must answer.
2. In `voiceos-integration/`: `bun install`, then `bun connect.ts` (readiness check) and `bun validate.ts && bun test && bun verify.ts`.
3. Install the folder **inside VoiceOS: Apps → Custom → Install from folder** (VoiceOS 0.1.43), pick `voiceos-integration/`, approve the permissions, make sure it is **On**. The VoiceOS docs say *Settings → Agent Mode → Integrations*; that is wrong for the app. You cannot do this step from a terminal.
4. After every change to `voiceos.integration.json` or `server.ts`, tell the user to press **Reload** on the integration (tools update on the next turn). Editing the repo does not update an installed copy.

## Do not

- **Do not trust "VoiceOS ran the command".** A generated Integration Studio integration (e.g. "CANtutor Editor", tools `cut_segment`, `inspect_timeline`, `add_chapter_marker`) replies "Action completed" without calling the Cut! backend. Check `%APPDATA%\VoiceOS\logs\main.log` for `Executing custom MCP tool: <id>/<tool>` and make sure `<tool>` is one of ours (`cut_here`, `zoom_here`, `open_video`, …). Tell the user to remove/disable any stand-in before debugging anything else.
- **Do not run the SDK commands from the VoiceOS "Build with code" page.** `bunx @voiceos/integration-sdk …` is a 404 (not published). `validate.ts` and `verify.ts` replace it, and no documented CLI installs a folder.
- **Do not edit VoiceOS's own files** (`%APPDATA%\VoiceOS\config.json`, `voiceos.db`). Never change the manifest `id`: VoiceOS keys settings and installs off it.
- **Do not put macOS bundle ids in hook `apps` lists.** They never match on Windows (VoiceOS reports e.g. `brave`, `chrome.exe`), so the hook silently never fires. The transcript hook has no `apps` filter; `isBrowserInFront()` in `voiceos-integration/lib/fastpath.ts` decides, and fails open when the frontmost app is unknown.
- **Do not assume the key is `fn`.** The push-to-talk key is the user's VoiceOS setting (Ctrl+Alt on at least one Windows setup). Commands only reach integrations from **Agent Mode**, not plain dictation.
- **Do not spawn `bun` through `cmd.exe` from tests.** `verify.ts` launches `process.execPath` directly for that reason.

## Platform facts

- Windows needs `ffmpeg` **and** `ffprobe`. If they aren't on PATH, `pip install static-ffmpeg` (the backend finds it) or set `FFMPEG` / `FFPROBE` in `backend/.env`. `connect.ts` can print ✗ for ffmpeg while the backend works; confirm with a real import.
- `make_sample.sh` is macOS-only (`say`). On Windows make a speech clip with SAPI (`System.Speech`) and ffmpeg, or use any short MP4.
- If VoiceOS runs a *copy* of the integration outside the repo, set **Configure → Cut! project folder** (`CUT_PROJECT_DIR`) to the repo root, or "Open Cut" can't find the backend and web app.
- VoiceOS gives integrations a bundled Bun via `VOICEOS_BUN` in its `run.cmd` / `run.sh` launchers; users don't need a system Bun just to run it, only to run the scripts above.

## Transcription

`CUT_TRANSCRIBER=auto` tries Backboard → OpenAI → local faster-whisper → none. Backboard only returns word timestamps when the options are nested under `voice.stt.provider_options.openai`; otherwise Cut! spreads the plain text over detected speech (`provider: backboard~`), which is approximate. Use `pip install -r backend/requirements-local.txt` + `CUT_TRANSCRIBER=local` to test word-level features without spending Backboard credits. `backend/.env` holds real keys and is git-ignored; never print or commit it.

## Testing without VoiceOS

- Type commands in the studio's command bar (press `/`), or call the backend directly: `POST /api/cmd/<tool>` with `{"args": {...}, "source": "web"}`.
- "Here" commands need a connected editor (WebSocket `/ws`, `{"type":"playhead","src":…,"out":…,"playing":true}`), or they answer "Open the Cut! editor in your browser and press play first."
- `bun verify.ts` (mock backend) and `bun verify.ts --live` (running backend with a clip loaded) speak real MCP over stdio exactly like VoiceOS does. When testing against a live session, prefer non-editing commands (`pause`, `status`) so you don't change the user's project.
