# Cut!

**Edit video by talking like a director.**

---

## The idea in 30 seconds

You press play on your raw video. When something should change, you just say it.

- "Cut." The clip is cut right there.
- "Zoom here." It zooms in at that moment.
- "Remove the dead air and every 'um'." Done for the whole video.
- "Make it vertical and export for TikTok." Done.

No timeline skills. No mouse. No keyboard. You watch, you talk, and the edit happens, the way a film director yells "cut!" and someone else does the work.

Cut! is a web app. **VoiceOS** is how you talk to it. You hold `fn`, speak, and VoiceOS turns your words into edits, finds your footage, and shares the result.

> **The demo video for this project was edited entirely with Cut!.**

---

## Why this matters

- Editing is the slowest part of making content. Creators report spending nearly 20 hours a week planning, filming and editing ([Manychat creator report](https://manychat.com/report/)).
- Today's editors (CapCut, Premiere, DaVinci Resolve, Descript) expect you to learn a timeline, shortcuts, or text-based editing.
- Short-form video is cut-heavy. Most of the work is small, repetitive decisions: cut here, zoom here, caption this.
- Those decisions are easy to **say** and slow to **do**. Cut! closes that gap.

---

## How it works (simple version)

1. **Upload** a clip in the Cut! web app.
2. Cut! **transcribes** it, so every word knows its exact time.
3. **Play** the video. Hold `fn` and speak commands as you watch.
4. Each command becomes an **edit** in a simple list (cut, zoom, caption, slow-mo).
5. Cut! **renders** a quick preview after every change.
6. Say **"Export for TikTok"** and you get the finished video.

---

## Two kinds of commands

### 1. "Right here" commands: tied to the moment you're watching
These are the core of Cut!. They apply at the current playhead position.

| You say | What happens |
|---|---|
| "Cut." | Splits the clip at this moment |
| "Delete this part." | Removes the current sentence |
| "Zoom here." | Punch-in zoom for about 1 second |
| "Slow-mo this." | Slows the current moment to 0.5× |
| "Caption 'bro what' here." | Adds a pop-up caption |
| "Mark this." | Drops a marker to come back to |

### 2. Whole-video commands: apply to everything
| You say | What happens |
|---|---|
| "Remove the dead air and every 'um'." | Strips silences and filler words |
| "Find where I talk about the price." | Jumps the playhead there |
| "Make that the hook." | Moves that section to the start |
| "TikTok-style captions, yellow on punchlines." | Word-by-word animated captions |
| "Make it vertical." | Reframes to 9:16 |
| "Do my usual." | Applies your saved editing style |
| "Export for TikTok." | Renders the final file |

### 3. Point-and-speak commands
Point your cursor at something, then speak:
- At a word in the transcript: "Delete this," "Make this the hook."
- At a caption: "Bigger," "Make this red."
- At a clip on the timeline: "Speed this up."

---

## How VoiceOS is integrated

VoiceOS is a voice assistant that lives in the **Mac notch** (the integration docs describe Mac only; Windows is unconfirmed). Its **Agent Mode** takes actions across apps. Cut! plugs in as a **custom integration**: a folder with a `voiceos.integration.json` manifest and a standard MCP server. VoiceOS launches the server, lists its tools, routes voice to them, and renders their results as native notch cards. Cut! uses VoiceOS for everything it's good at and adds what it can't do natively: understanding video, timelines and playheads.

Integration surfaces we use (all documented at [docs.voiceos.com/integrations](https://docs.voiceos.com/integrations)):

| Surface | Used for |
|---|---|
| Tools (MCP, `local-mcp` stdio) | Every edit command |
| Fast intents | Instant "Cut", "Zoom here", "Mark this" |
| Hooks (`transcript`, `turnComplete`) | Lowest-latency commands; style learning |
| Confirmation cards | Export, bulk rewrites |
| Glance cards / widgets | Edit stats, preview thumbnail |
| Background tools + `notify` | Export progress and "done" reminder |
| `asr.vocabulary` | Better recognition of "zoom here", "dead air", brand names |
| Preferences / setup fields | Backend URL, injected as env vars |

### Layer 1: Control (MCP tools)
Every voice command maps to a tool exposed by the Cut! MCP server. See [MCP tools](#mcp-tools).

### Layer 2: The notch as an editing monitor
VoiceOS integrations can render UI in the notch:
- **Confirmation cards** for bulk or irreversible actions. "Remove the intro" shows the start and end times, editable before you approve. Single-moment edits like "cut" skip the card so rapid-fire directing works.
- **Glance cards** (1-3 blocks: `header`, `keyValue`, `stats`, `progress`, bars) for live stats: `1:52 → 0:38 · 23 ums removed`.
- **Custom widget HTML** (sandboxed, no network, 60-420 px tall, data capped at 16 KB) for a tiny preview. Frames must be inlined as small data URIs.

### Layer 3: Pointing (cursor context)
The VoiceOS docs don't say cursor position reaches custom tools. So **don't depend on it**: the Cut! web app tracks which transcript word, caption or clip your mouse is over and sends it to the backend, and "this" resolves from that.

### Layer 4: Export + notify (no third-party chat apps)
Out of scope for this hackathon: WhatsApp, iMessage, Notion, and other native chat/file integrations. The finish line is Cut!'s own `export` tool.
- **Export:** "Export for TikTok" runs as a VoiceOS background tool and renders the final file.
- **Notify:** `triggerReminder` (with `notify` permission) pings you when the export finishes, with an "Open file" button.

### Layer 5: Learning your style (hooks + Backboard memory)
VoiceOS exposes no "dictation history" API. Instead, Cut! declares a `turnComplete` hook (needs the `transcript` permission, scope `agent`) that receives each finished turn's transcript, response and tools used. The backend stores the command text and asks Backboard (memory `Auto`, one `assistant_id` per user) to spot repeats. Cut! then offers to save them:
> "You always ask for yellow captions, a punch zoom on the punchline, and no dead air. Save that as 'my style'?"

After that, **"Do my usual"** runs the whole edit in one command. Brand names and slang go in the manifest's `asr.vocabulary` (max 50 terms; the host only uses about 10 terms / 1 KiB across all apps, so put the most important first) and the user's VoiceOS dictionary.

### Layer 6: Edit while you film *(stretch)*
While recording at your desk, hold `fn` and say "Bad take" or "Keep that." Markers land in real time, so the edit is mostly done when you stop recording.

### Layer 7: Ship as a VoiceOS app *(stretch)*
The folder is already the unit of distribution: anyone can install it with **Install from folder**. For a hosted backend, switch the runtime to `remote-mcp` (Streamable HTTP). VoiceOS stores secrets declared in `auth`/`preferences` and injects them as env vars (brokered `oauth2` is not shipped yet).

---

## Architecture

```mermaid
flowchart LR
    U[You: hold fn + speak] --> V[VoiceOS Agent Mode]
    V -->|tool call| M[Cut! MCP server]
    M -->|read playhead / write edits| B[Backend API]
    W[Cut! web app: player + transcript + timeline] <-->|realtime sync| B
    B --> T[Backboard.io messages API: transcription + GPT for semantic commands]
    B --> R[Render worker: ffmpeg]
    R -->|preview / export| W
    V -->|background + notify| N[Export done reminder in VoiceOS]
```

**The key loop:** you speak → VoiceOS calls a Cut! tool → the backend updates the edit list → the web app re-renders the preview → you see the change.

**Two audio paths (not the same job):** VoiceOS handles *command* voice (`fn` → Agent Mode → MCP tools). Backboard STT handles *footage* transcription (word timestamps for snap-to-word, fillers, captions) plus the GPT calls for semantic commands and style memory.

---

## Tech stack

| Part | Choice |
|---|---|
| Web app | Next.js + React, video player, transcript panel, timeline |
| Realtime sync | WebSocket on the FastAPI backend (`/ws`): playhead + pointer in, state + events out. No database needed; projects live on disk. |
| Backend | Python FastAPI |
| Transcription (footage only) | Backboard.io `POST /threads/messages` with `audio_file` + `voice.stt` (`whisper-1`, `response_format: "verbose_json"`, word timestamps). Not used for live commands — those are VoiceOS. Extract audio with ffmpeg first (upload size limits). **Verify word timestamps come back in `voice_records.stt.provider_output` in the first hour**; fallback is ElevenLabs `scribe_v2` with `timestamps_granularity: "word"`, also via Backboard |
| Silence detection | ffmpeg `silencedetect` filter |
| Rendering | ffmpeg: `trim`/`concat` for cuts, `crop`+`scale` for zooms, `setpts`/`atempo` for slow-mo, ASS subtitles for captions |
| Language understanding | GPT model via the Backboard.io messages API (see below) for semantic commands ("make the price part the hook") |
| VoiceOS integration | Integration folder: `voiceos.integration.json` manifest + TypeScript MCP server (`local-mcp`, stdio, run with Bun), installed with **Install from folder** |

### Backboard.io messages API

All LLM and transcription calls go through one endpoint and one key. Base URL `https://app.backboard.io/api`, header `X-API-Key: $BACKBOARD_API_KEY`.

```python
import os, json, requests

BB = "https://app.backboard.io/api"
H = {"X-API-Key": os.environ["BACKBOARD_API_KEY"]}

def ask(content: str, system_prompt: str, thread_id: str | None = None) -> dict:
    body = {
        "content": content,
        "system_prompt": system_prompt,   # per request, not persisted
        "llm_provider": "openai",
        "model_name": os.environ.get("BACKBOARD_MODEL", "gpt-4o-mini"),
        "json_output": True,              # ask for a JSON object (edit ops)
        "memory": "off",
        "stream": False,
    }
    if thread_id:
        body["thread_id"] = thread_id     # omit to auto-create
    r = requests.post(f"{BB}/threads/messages", json=body, headers=H, timeout=20)
    r.raise_for_status()
    return r.json()                       # has "content", "thread_id", "assistant_id"
```

- **Semantic commands** (`find`, `make_hook`, "do my usual"): send the transcript plus the user request, get back a JSON edit op, validate it against the edit-list schema, then apply it. Use a small, fast model (for example `gpt-4o-mini`) for latency.
- **Style learning:** reuse one `assistant_id` per user with `memory: "Auto"` so Backboard remembers repeated preferences across sessions.
- **Transcription:** `multipart/form-data` with `audio_file`, `voice={"stt":{"provider":"openai","model":"whisper-1","provider_options":{"openai":{"response_format":"verbose_json","timestamp_granularities":["word"]}}}}` and `send_to_llm=false`. The options **must** be nested under `provider_options.openai` (placed directly on `stt` they are ignored and `provider_output` is `null`). Words arrive in `voice_records.stt.provider_output.openai.words` (verified).
- Treat model output as untrusted: parse JSON, validate, clamp times to the video duration.

---

## Core data model: the edit list

Every command changes one JSON document, stored in **source** time. Rendering is a pure function of this list, which makes undo trivial: the backend compiles it into a *plan* (ordered source pieces with rate + zoom, and caption events in output time) that drives both the live browser preview and the ffmpeg export. `split` is what “Cut.” adds; `cut` ranges are removals.

```json
{
  "source": "raw.mp4",
  "duration": 112.4,
  "aspect": "9:16",
  "captionStyle": { "preset": "pop", "color": "#FFFFFF", "highlight": "#FFD400" },
  "edits": [
    { "type": "split",   "at": 9.7 },
    { "type": "cut",     "start": 3.2,  "end": 5.9,  "reason": "dead air" },
    { "type": "zoom",    "at": 18.4,    "duration": 1.2, "scale": 1.3 },
    { "type": "slowmo",  "start": 40.1, "end": 42.0, "rate": 0.5 },
    { "type": "caption", "start": 12.0, "end": 13.1, "text": "bro what", "style": "pop-yellow" },
    { "type": "move",    "start": 61.0, "end": 68.5, "to": 0, "reason": "hook" }
  ]
}
```

---

## The "here" problem (and how Cut! solves it)

There's about a 1-second gap between when you say "cut" and when the tool runs. If Cut! used the raw playhead time, every cut would land late.

**Fix: snap to the transcript.**
1. The web player streams its current time to the backend about 10 times per second.
2. When a "here" tool runs, Cut! takes the playhead time from when you started speaking: current time minus the spoken command's `audioDurationMs` + ~350 ms on the hook path, or minus a configurable latency (default 1200 ms) on the agent path. Paused? The frame on screen is "here".
3. It **snaps** that time to the nearest word boundary or pause within ±0.6 s.

Result: cuts land cleanly between words, every time.

**Latency budget.** The path is speech recognition → agent routing → MCP call → backend. Two VoiceOS features shorten it:
- **Fast intents** for the short "here" commands ("Cut", "Zoom here", "Slow-mo this", "Mark this") skip the full agent loop (selection budget 600 ms).
- A **`transcript` hook** (500 ms budget, fails open) can recognise a "here" command, call the backend directly and return `decision: "handled"`, so the agent never runs. This needs the `transcript` permission and shows a callout at install, so the manifest summary must say Cut! listens for editing commands.

Keep the snapping window and measured-latency offset as the safety net either way, plus **"Earlier" / "Later"** to nudge the last edit by 0.3 s.

---

## MCP tools

| Tool | Arguments | What it does |
|---|---|---|
| `cut_here` | — | Split at the (snapped) playhead |
| `delete_here` | `scope`: `"word"` \| `"sentence"` | Remove the current word or sentence |
| `zoom_here` | `scale?`, `duration?` | Punch-in zoom |
| `slowmo_here` | `rate?`, `duration?` | Slow motion |
| `caption_here` | `text`, `style?` | Add a caption at this moment |
| `mark_here` | `label?` | Drop a marker |
| `remove_fillers` | `include_silence: bool` | Strip "um/uh/like" and dead air |
| `find` | `query` | Semantic search over the transcript; moves the playhead |
| `make_hook` | `query` | Move the matching section to the start |
| `set_caption_style` | `preset`, `color?`, `highlight?` | Change caption look |
| `reframe` | `aspect`: `"9:16"` \| `"1:1"` \| `"16:9"` | Change aspect ratio |
| `apply_style` | `name` | Run a saved style ("my usual") |
| `save_style` | `name` | Save your repeated commands as a style |
| `speed_clip` | `rate?` | Speed up the clip you point at ("Speed this up") |
| `edit_caption` | `size?`, `color?`, `text?` | Change the caption you point at ("Bigger", "Make this red") |
| `nudge_last` | `direction`, `seconds?` | Move the last edit earlier/later |
| `playback` | `action`, `seconds?` | Play / pause / restart / skip, so the session is hands-free |
| `status` | — | Length before/after, edit count, current frame (widget) |
| `undo` / `redo` | — | Step through edit-list history |
| `export` | `platform`: `"tiktok"` \| `"reels"` \| `"shorts"` \| `"youtube"` | Final render |

**VoiceOS rules these tools must follow** (from the [integration docs](https://docs.voiceos.com/integrations/tools)):

- **Descriptions are routing rules.** Write "what it does + Use when the user says ...". A vague description makes the tool invisible to the agent.
- **Return data and a card.** The model narrates from the JSON; the user sees the glance card (1-3 blocks). Never put information only in the card.
- **Confirmations:** VoiceOS wants a `confirmation` card on tools that *act*, shown before your code runs. Rapid-fire editing can't stop for a card on every "cut". So all moment tools (`cut_here`, `delete_here`, `zoom_here`, etc.) are **undoable** and declare **no** confirmation — including deletes. Only `export` and bulk rewrites (`remove_fillers`, `make_hook`) get one.
- **Long tools:** anything over ~20 s (`export`) uses `execution.mode: "background"` plus the `background` permission. VoiceOS shows progress in the side notch and a card when done. Sync tools should return well under 30 s (use ~8 s timeouts on backend calls).
- **Throw on failure** with an actionable message. Never claim success.
- **Permissions:** declare `network` with the backend domain, and `notify` for "export finished" reminders.

Illustrative server sketch (Python MCP SDK, stdio). The shipped server is TypeScript: [`voiceos-integration/server.ts`](voiceos-integration/server.ts) serves `tools/list` straight from the manifest and forwards each call to the backend. The manifest is in [`voiceos.integration.json`](#voiceos-manifest).

```python
import json, os
import requests
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("cut")
API = os.environ["CUT_API_URL"]  # injected by VoiceOS from the manifest preference

def glance(*blocks):
    return {"_voiceos_glance": {"blocks": list(blocks)}}

@mcp.tool()
def cut_here() -> str:
    """Split the video at the moment currently playing in the Cut! editor.
    Use when the user says 'cut', 'cut here', or 'split this'."""
    r = requests.post(f"{API}/edits/cut_here", timeout=8)
    r.raise_for_status()
    d = r.json()
    return json.dumps({
        "time": d["time"], "duration": d["duration"],
        **glance(
            {"type": "header", "title": "Cut!", "trailing": "Cut"},
            {"type": "keyValue", "pairs": [["At", f"{d['time']:.2f}s"], ["Length", f"{d['duration']:.1f}s"]]},
        ),
    })

if __name__ == "__main__":
    mcp.run(transport="stdio")
```

### VoiceOS manifest

`voiceos.integration.json` (excerpt; full file: [`voiceos-integration/voiceos.integration.json`](voiceos-integration/voiceos.integration.json)):

```json
{
  "schemaVersion": 1,
  "id": "com.cantutor.cut",
  "version": "0.1.0",
  "name": "Cut!",
  "summary": "Edit video by voice: cut, zoom, caption and export while it plays.",
  "publisher": { "id": "pub_cut", "name": "Cut! team" },
  "runtime": { "kind": "local-mcp", "command": "bun", "args": ["server.ts"] },
  "permissions": [
    { "kind": "network", "domains": ["localhost", "127.0.0.1"] },
    { "kind": "background" },
    { "kind": "notify" },
    { "kind": "transcript", "scope": "agent" }
  ],
  "hooks": { "transcript": { "apps": ["com.google.Chrome", "com.apple.Safari", "company.thebrowser.Browser"] }, "turnComplete": {} },
  "preferences": [
    { "name": "CUT_API_URL", "title": "Cut! backend URL", "type": "text", "default": "http://localhost:8000" }
  ],
  "asr": { "vocabulary": ["Cut", "zoom here", "slow-mo", "dead air", "B-roll", "TikTok"] },
  "tools": [
    {
      "name": "cut_here",
      "title": "Cut here",
      "description": "Split the video at the moment currently playing in the Cut! editor. Use when the user says 'cut', 'cut here', or 'split this'.",
      "inputSchema": { "type": "object", "properties": {} }
    },
    {
      "name": "export",
      "title": "Export video",
      "description": "Render the final video for a platform. Use when the user says 'export' or 'export for TikTok'.",
      "inputSchema": {
        "type": "object",
        "properties": { "platform": { "type": "string", "enum": ["tiktok", "reels", "shorts", "youtube"] } },
        "required": ["platform"]
      },
      "execution": { "mode": "background", "estimatedDurationMs": 30000 },
      "confirmation": {
        "schemaVersion": 1,
        "root": {
          "type": "card",
          "title": "Export video",
          "children": [{ "type": "select", "bind": "{{platform}}", "label": "Platform", "required": true,
            "options": [{ "label": "TikTok (9:16)", "value": "tiktok" }, { "label": "Instagram Reels (9:16)", "value": "reels" },
                        { "label": "YouTube Shorts (9:16)", "value": "shorts" }, { "label": "YouTube", "value": "youtube" }] }],
          "footer": [{ "type": "actions", "items": [
            { "label": "Cancel", "role": "cancel" },
            { "label": "Export", "role": "confirm", "color": "accent" }
          ] }]
        }
      }
    }
  ],
  "intents": [
    {
      "name": "cut_now",
      "tool": "cut_here",
      "description": "Cut the video at the current playhead.",
      "utterances": { "en": ["Cut", "Cut here", "Split this"] },
      "response": { "en": "Cut." }
    }
  ]
}
```

`intents` give short commands a fast path (a 600 ms selector runs alongside the normal agent). Run `verify` from the SDK's `init` template after every change; it speaks real MCP to the server the way VoiceOS does and catches bad glance blocks.

---

## Getting started

See [README.md](README.md) for the full guide.

```bash
cp backend/.env.example backend/.env   # BACKBOARD_API_KEY etc. (all optional)
scripts/dev.sh                         # backend :8000 + web :3000
scripts/make_sample.sh                 # optional: samples/demo.mp4 with real speech, ums and pauses

cd voiceos-integration && bun install && bun validate.ts && bun verify.ts
```

**Connect to VoiceOS:** Settings → Agent Mode → Integrations → **Install from folder**, then pick `voiceos-integration/`. After edits, press **Reload** on the integration (it re-reads the manifest and restarts the server; tools update next turn).

**Without VoiceOS:** open `http://localhost:3000/?dev=1` and type what you would say.

**Environment variables** (`backend/.env`):

```
BACKBOARD_API_KEY=...         # Backboard.io: transcription + semantic commands + style memory
BACKBOARD_MODEL=gpt-4o-mini   # any GPT model Backboard offers (llm_provider=openai)
OPENAI_API_KEY=...            # optional direct fallback
CUT_TRANSCRIBER=auto          # auto | backboard | openai | local | none
CUT_LATENCY_MS=1200           # agent-path "here" offset
```

Transcription falls back to local faster-whisper (`pip install -r backend/requirements-local.txt`) and then to no transcript (cuts snap to pauses). The VoiceOS integration only needs `CUT_API_URL`, declared as a manifest `preference` that VoiceOS injects as an env var. Never put keys in the integration folder.

---

## Demo video script (~90 seconds)

1. **Hook (0:00):** "This video was edited without touching a mouse or keyboard."
2. **Raw clip (0:05):** show the messy original: rambling, long pauses.
3. **Cleanup (0:15):** "Remove the dead air and every 'um'." The timeline visibly shrinks.
4. **Directing (0:25):** rapid-fire while playing: "Cut." "Zoom here." "Slow-mo this."
5. **Point and speak (0:40):** point at a sentence in the transcript and say "Make this the hook." It reorders.
6. **Style (0:50):** "TikTok captions, yellow on punchlines." Captions pop in.
7. **Export (1:00):** "Make it vertical. Export for TikTok." VoiceOS shows a confirmation, then a done reminder.
8. **Payoff (1:15):** before/after side by side, with a timer: *edited in 1:52*.
9. **Close (1:25):** "Everything you just watched was cut with Cut!."

---

## What makes Cut! different

| | Timeline editors (Premiere, Resolve) | Quick editors (CapCut) | Text-based (Descript) | **Cut!** |
|---|---|---|---|---|
| Skill needed | High | Medium | Medium | **None: just talk** |
| Edits tied to the moment you're watching | Via shortcuts | Via taps | Via text selection | **Via voice, in real time** |
| Voice directing while you watch | No | No | No | **Yes, through VoiceOS** |
| Learns your style | Presets | Templates | Templates | **From what you actually say** |

---

## Build plan

| Priority | Scope |
|---|---|
| **Must have** | Upload + transcription · "here" tools with transcript snapping · remove fillers · captions · export · live preview |
| **Makes it deep** | Point-and-speak on the transcript · glance-block stats · export confirmation + done reminder |
| **Wow finish** | "Do my usual" style learning |
| **Stretch** | Edit-while-filming markers · auto-reframe that follows your face · publish as a VoiceOS app |

**Practical tips**
- Keep demo clips to 30–60 seconds.
- Render low-resolution previews while editing; export full quality only at the end.
- Keep the edit list as the single source of truth so undo always works.

---

## Open questions for the VoiceOS team

Confirmed by the [VoiceOS integration docs](https://docs.voiceos.com/integrations): confirmation cards, glance blocks, custom widgets, `remote-mcp`, hooks, fast intents and `asr.vocabulary` all exist. The Integration SDK is in **developer preview** (`schemaVersion: 1`). Still unconfirmed:

- Does the **Integration SDK / hooks** ship in the VoiceOS build we have at the event? (Check with `bunx @voiceos/integration-sdk init`.)
- Is **cursor position** passed into custom tool calls, or only to the agent? (Not in the docs. Hooks receive `frontmostApp`, not a cursor.)
- Is there a **Windows** build with integrations? The docs only describe the **Mac notch**.
- Does the `transcript` hook include **timing** (when speech started)? If not, we measure latency ourselves.
Cut! works without any of these. The web app's own playhead and hover tracking cover the core experience. Out of scope: chaining into WhatsApp / iMessage / Notion / Files.

---

## Privacy

- Video is processed by your own backend and never shared without a spoken "send" or "export." Only extracted audio (for transcription) and transcript text (for semantic commands) go to Backboard.io.
- Cut! uses VoiceOS hooks, which read command transcripts. The manifest summary says so, and users can switch hooks off with VoiceOS's Transcript access toggle.
- Voice commands are used to make edits, not stored as audio.
- Style learning keeps only command text (e.g. "yellow captions"), never recordings.

---

## Hackathon context

Built for **Terminal X26**. Prompt: *"Build a web app that integrates VoiceOS."*

## Team

_TBD_

## License

MIT
