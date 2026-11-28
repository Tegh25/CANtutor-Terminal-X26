# Cut!

**Edit video by talking like a director.**

---

## The idea in 30 seconds

You press play on your raw video. When something should change, you just say it.

- "Cut." The clip is cut right there.
- "Zoom here." It zooms in at that moment.
- "Remove the dead air and every 'um'." Done for the whole video.
- "Make it vertical and send it to Priya." Exported and sent.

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

1. **Upload** a clip, or say "Find the clip from Saturday's gym session."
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

VoiceOS is a voice app for Mac and Windows. You hold `fn` to speak, and its **Agent Mode** takes actions across apps. Cut! plugs into it as a **custom integration** (an MCP server). Cut! uses VoiceOS for everything it's good at and adds what it can't do natively: understanding video, timelines and playheads.

### Layer 1: Control (MCP tools)
Every voice command maps to a tool exposed by the Cut! MCP server. See [MCP tools](#mcp-tools).

### Layer 2: The notch as an editing monitor *(check availability)*
VoiceOS's newer integration format supports UI in the Mac notch:
- **Confirmation cards** for destructive edits. "Remove the intro" shows the start and end times so you can adjust them before applying.
- **Glance blocks** for live stats: `1:52 → 0:38 · 23 ums removed · rendering 64%`.
- **Widget HTML** for a tiny preview of the current frame.

### Layer 3: Pointing (cursor context)
VoiceOS uses your cursor position as context. Cut! also tracks which transcript word, caption or clip your mouse is over, as a reliable fallback, so "this" always resolves correctly.

### Layer 4: The whole creator workflow (Agent Mode + native integrations)
Cut! doesn't rebuild what VoiceOS already does:
- **Find footage:** "Find the clip from Saturday." VoiceOS searches your files, then `import_clip` loads it.
- **Pull assets:** "Use the B-roll Sam sent on WhatsApp," "Use my Notion script for captions."
- **Share:** "Send it to Priya on iMessage for feedback."
- **Schedule:** "Remind me to post it at 7 pm," using VoiceOS reminders.

### Layer 5: Learning your style (dictation history)
Cut! looks at the editing commands you repeat and offers to save them:
> "You always ask for yellow captions, a punch zoom on the punchline, and no dead air. Save that as 'my style'?"

After that, **"Do my usual"** runs the whole edit in one command. Brand names and slang go in VoiceOS's custom dictionary so captions spell them correctly.

### Layer 6: Edit while you film *(stretch)*
While recording at your desk, hold `fn` and say "Bad take" or "Keep that." Markers land in real time, so the edit is mostly done when you stop recording.

### Layer 7: Ship as a VoiceOS app *(stretch)*
Package Cut! with a VoiceOS manifest so anyone can install it from a link, connect over remote MCP to the hosted backend, and let VoiceOS manage API secrets (for example, for posting to YouTube Shorts).

---

## Architecture

```mermaid
flowchart LR
    U[You: hold fn + speak] --> V[VoiceOS Agent Mode]
    V -->|tool call| M[Cut! MCP server]
    M -->|read playhead / write edits| B[Backend API]
    W[Cut! web app: player + transcript + timeline] <-->|realtime sync| B
    B --> T[Transcription: Whisper API, word timestamps]
    B --> R[Render worker: ffmpeg]
    R -->|preview / export| W
    V -->|native integrations| X[Files, WhatsApp, iMessage, Notion, Reminders]
```

**The key loop:** you speak → VoiceOS calls a Cut! tool → the backend updates the edit list → the web app re-renders the preview → you see the change.

---

## Tech stack

| Part | Choice |
|---|---|
| Web app | Next.js + React, video player, transcript panel, timeline |
| Realtime sync | Supabase Realtime or Convex (playhead + edit list) |
| Backend | Python FastAPI (or Next.js API routes) |
| Transcription | OpenAI Whisper API with word-level timestamps |
| Silence detection | ffmpeg `silencedetect` filter |
| Rendering | ffmpeg: `trim`/`concat` for cuts, `crop`+`scale` for zooms, `setpts`/`atempo` for slow-mo, ASS subtitles for captions |
| Language understanding | LLM for semantic commands ("make the price part the hook") |
| VoiceOS integration | MCP server (Python `mcp` SDK) registered as a custom integration |

---

## Core data model: the edit list

Every command changes one JSON document. Rendering is a pure function of this list, which makes undo trivial.

```json
{
  "source": "raw.mp4",
  "duration": 112.4,
  "aspect": "9:16",
  "captionStyle": { "preset": "pop", "color": "#FFFFFF", "highlight": "#FFD400" },
  "edits": [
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
2. When a "here" tool runs, Cut! takes the playhead time from when you started speaking (current time minus measured latency).
3. It **snaps** that time to the nearest word boundary or pause within ±0.6 s.

Result: cuts land cleanly between words, every time.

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
| `import_clip` | `path` | Load footage found by VoiceOS |
| `undo` / `redo` | — | Step through edit-list history |
| `export` | `platform`: `"tiktok"` \| `"reels"` \| `"shorts"` \| `"youtube"` | Final render |

Example (Python MCP SDK):

```python
from mcp.server.fastmcp import FastMCP
import requests

mcp = FastMCP("cut")
API = "https://your-cut-backend.example.com"

@mcp.tool()
def cut_here() -> str:
    """Cut the video at the moment currently playing in the Cut! editor."""
    r = requests.post(f"{API}/edits/cut_here").json()
    return f"Cut at {r['time']:.2f}s. Video is now {r['duration']:.1f}s."

if __name__ == "__main__":
    mcp.run(transport="stdio")
```

---

## Getting started

> These steps reflect the planned setup. Update them as the code lands.

```bash
# 1. Web app
cd web && npm install && npm run dev

# 2. Backend + render worker (needs ffmpeg on PATH)
cd backend && pip install -r requirements.txt && uvicorn main:app --reload

# 3. MCP server
cd mcp && pip install mcp requests
```

**Connect to VoiceOS:** Settings → Integrations → Custom Integrations → **Add**. Name it `Cut!` and set the launch command to:

```
python3 /path/to/cut/mcp/server.py
```

**Environment variables**

```
OPENAI_API_KEY=...        # transcription + semantic commands
SUPABASE_URL=...          # or CONVEX_URL
SUPABASE_KEY=...
```

---

## Demo video script (~90 seconds)

1. **Hook (0:00):** "This video was edited without touching a mouse or keyboard."
2. **Raw clip (0:05):** show the messy original: rambling, long pauses.
3. **Cleanup (0:15):** "Remove the dead air and every 'um'." The timeline visibly shrinks.
4. **Directing (0:25):** rapid-fire while playing: "Cut." "Zoom here." "Slow-mo this."
5. **Point and speak (0:40):** point at a sentence in the transcript and say "Make this the hook." It reorders.
6. **Style (0:50):** "TikTok captions, yellow on punchlines." Captions pop in.
7. **Workflow (1:00):** "Make it vertical, export, and send it to Priya on iMessage."
8. **Payoff (1:15):** before/after side by side, with a timer: *edited in 1:52*.
9. **Close (1:25):** "Everything you just watched was cut with Cut!."

---

## What makes Cut! different

| | Timeline editors (Premiere, Resolve) | Quick editors (CapCut) | Text-based (Descript) | **Cut!** |
|---|---|---|---|---|
| Skill needed | High | Medium | Medium | **None: just talk** |
| Edits tied to the moment you're watching | Via shortcuts | Via taps | Via text selection | **Via voice, in real time** |
| Finds footage, shares, schedules | No | Partly | No | **Yes, through VoiceOS** |
| Learns your style | Presets | Templates | Templates | **From what you actually say** |

---

## Build plan

| Priority | Scope |
|---|---|
| **Must have** | Upload + transcription · "here" tools with transcript snapping · remove fillers · captions · export · live preview |
| **Makes it deep** | Point-and-speak on the transcript · confirmation card for deletes · glance-block stats · "find the clip" + "send to Priya" |
| **Wow finish** | "Do my usual" style learning |
| **Stretch** | Edit-while-filming markers · auto-reframe that follows your face · publish as a VoiceOS app |

**Practical tips**
- Keep demo clips to 30–60 seconds.
- Render low-resolution previews while editing; export full quality only at the end.
- Keep the edit list as the single source of truth so undo always works.

---

## Open questions for the VoiceOS team

- Does this event's VoiceOS version support **confirmation cards, glance blocks, widget HTML and remote MCP**?
- Is **cursor context** passed into custom tool calls, or only to the agent?
- Where can an integration read **dictation history** (for style learning)?
- Can Agent Mode **speak tool results back** aloud?

Cut! works without any of these. The web app's own playhead and hover tracking cover the core experience.

---

## Privacy

- Video is processed by your own backend and never shared without a spoken "send" or "export."
- Voice commands are used to make edits, not stored as audio.
- Style learning keeps only command text (e.g. "yellow captions"), never recordings.

---

## Hackathon context

Built for **Terminal X26**. Prompt: *"Build a web app that integrates VoiceOS."*

## Team

_TBD_

## License

MIT
