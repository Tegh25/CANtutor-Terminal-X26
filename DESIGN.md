# Cut! design

The design authority for the web app. Product constraints in `CLAUDE.md` (free, local, honest, voice-first, simple) override anything here.

## What the screens are for

| Surface | Mode | Its job |
|---|---|---|
| `/studio` | Operate | Turn one raw take into a finished MP4 with as few decisions as possible, and make every change visible and reversible. |
| `/` (landing) | Persuade | Say what Cut! is in one screen, show the one command, get people to the studio. |

The studio is a working tool first. The world contributes type, palette, density and one signature move. It never changes the layout model or the controls.

## World: graded teal

A colour grade: teal shadows and warm highlights. There are two accents, and each has one job:

- **Cyan `--voice`** is what you said: the mic, what was heard, the command bar focus, the examples.
- **Amber `--cut`** is what Cut! did: seams, removed words, the current history step, "Checked" exports.

Red `--alert` is used for errors only.

| Token | Value | Use |
|---|---|---|
| `--base` | `#0f1b1e` | page |
| `--base-2` | `#132328` | raised surfaces, command bar, track |
| `--base-3` | `#1a2e34` | hover, wells, mic button |
| `--line` | `#27424a` | hairlines between regions |
| `--mist` | `#e6efec` | primary text, the selected view |
| `--dim` | `#8ea7a3` | secondary text |
| `--hint` | `#7a9592` | small secondary text and placeholders (5:1 on `--base-2`) |
| `--faint` | `#5b7774` | decoration and disabled controls only (3.3:1, never text people need to read) |
| `--voice` / `--voice-ink` | `#6fe3e1` / `#0b3b3d` | speech |
| `--cut` / `--cut-ink` | `#ffb347` / `#3a2300` | edits |
| `--alert` | `#ff7a68` | errors |

Radii: 8 / 14 / 22 px, plus pills (999px) for commands and switches. The easing is `cubic-bezier(.2,.8,.2,1)`.

## Signature move: the seam

Wherever Cut! joined two parts of the recording, there is an amber mark. The same fact shows up in three places:

- **Timeline:** a 3 px amber seam at each join in the edited view. The Original view hatches every removed span amber over the full recording.
- **Transcript:** removed words are struck through in amber, and filler words are amber text.
- **History:** the current state gets an amber dot.

Everything amber is derived from the edit list. Nothing amber is decorative.

## Type

The typeface is Archivo Variable, self-hosted through `@fontsource-variable/archivo` so the app has no network dependency.

- Display uses the width axis at 118–125%.
- Reading text is 100%.
- Timecodes use tabular figures everywhere (`font-variant-numeric: tabular-nums` on `body`).
- Body text is 15–16 px, panel text 13.5–14 px, and the floor is 12 px.

Burned-in caption previews use Arial Black on purpose. The exporter renders captions with Arial Black on Windows (`render.py` `FONT_CANDIDATES`), so the preview matches the file. The Impeccable detector flags this as an "overused font". That flag is accepted here because preview–export parity matters more.

## Studio layout

```
┌ Cut!  file.mp4  0:31.2 → 0:19.8  [Edited|Original]                      ● ⏱  New clip ┐
├────────────────────────────────────────────────────────┬─────────────────────────────┤
│                      picture                           │ Transcript (struck = removed)│
│                                                        │ History (click to go back)   │
│ 0:04.2           3 cuts · 11.4s removed        0:19.8  │ Exports (Checked = ffprobe)  │
│ ▕▔▔▔▔▔│▔▔▔▔▔▔▔▔│▔▔▔▔▔▔▔▔▔▔▔│▔▔▔▔▔▔▏ seams              │ Activity                     │
│ (mic) Say or type what you want done           Enter   │ What you can say (tested)    │
│ "heard" · ✓ Open · ✓ Remove pauses · ◌ Captions · ○ Export                            │
└────────────────────────────────────────────────────────┴─────────────────────────────┘
```

The picture dominates. One command bar serves typing, the local mic and VoiceOS. Below 1040 px the right column stacks under the picture.

## Voice states

| State | What shows | What it's based on |
|---|---|---|
| Ready | Mic button, placeholder, one "Example: …" that fills the bar (Enter runs it) | Idle |
| Listening | Cyan ring scaled by the live input level, "Let go to send" | The `AnalyserNode` RMS of the real microphone |
| Transcribing | "Transcribing on this computer" plus a spinner (no percentage) | The `/api/voice` request in flight |
| Working | Job checklist: pending ○ → running spinner → ✓ done / – nothing to do / ✕ failed, with real seconds per step | Backend `job` websocket messages |
| Done | Result line; for multi-step requests, "Undo reverses all of it" | The response |
| Error | Alert text naming the problem and the fix | The response |

There are no fake waveforms, progress bars or percentages. If a percentage isn't known, the indicator is indeterminate.

## Measured progress

Slow steps (transcribing, exporting) show a **progress line**: label, a 3 px amber bar, and "42% · 7s so far · about 9s left (estimate)".
- **The percentage is measured.** For transcription it is how far the speech model has got through the audio. For an export it is the seconds of video ffmpeg has written.
- **Steps that can't be measured** (loading the model, checking for missed hesitations, checking the file) show the indeterminate bar.
- **The time left** is labelled an estimate. It only appears once 8% is done.
- **It never shows 100%.** The line disappears once the step has finished and checked its own output.
- **Exports have Stop.** Stopping deletes the partial file.
- **Where it shows:** in the Transcript panel while transcribing. While exporting, it shows under the request's checklist when a request is running, otherwise in the Exports panel. It is never shown in two places at once.

## Joins

- **Default: plain jump cuts.**
- **"Smooth the cuts"** alternates the framing at each cut (full, then 8% tighter), so a join reads as a change of shot.
  - A blended dissolve was tried and rejected: on a talking head it double-exposes the face.
  - The preview shows exactly what the export will be.
  - The timeline marks only zooms the user asked for (1.15× and up), not this alternation.
- **Paused preview:** a small "Space to play" chip in the lower-left corner, never over the speaker's face.
- **Caption preview** uses the exporter's own sizing rule: 5% of the frame height (7.5% for landscape), shrunk until the line fits 90% of the width, on one line. What you see is the size in the file.

## Controls and keys

| Key | Action |
|---|---|
| Space | Play / pause |
| `/` | Focus the command bar |
| Hold V (or hold the mic button) | Talk; let go to send. Tapping the mic listens until a pause. Esc cancels. |
| Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) | Undo / redo |
| B | Switch between Edited and Original |

## Motion

The only authored moment is a job step completing: its check draws in over 0.35 s. Everything else is a state change answering an action: the mic ring, spinners and the view switch.

`prefers-reduced-motion` turns animations into instant state changes (`base.css`).

## Accessibility floor

- Visible `:focus-visible` ring in cyan.
- Every icon button has an `aria-label`.
- Live regions announce voice status and the flash message.
- Body, placeholder and small text meet 4.5:1 on `--base` and `--base-2` (`--dim` 6.3:1, `--hint` 5.0:1). `--faint` is used only for decoration and disabled controls.
- Keyboard: the command bar, mic, view switch, New clip, history steps, examples and exports are all reachable with Tab.

## Copy rules

- Name the action ("Transcribe now", "Open the studio").
- Errors say what happened and what to do next.
- No invented numbers. Times shown are measured on this computer: transcription seconds, per-step seconds, export check. The modeled "time saved" meter was removed.
- Only advertise phrasings covered by `backend/tests/test_intent.py`. `web/lib/examples.ts` is checked against `intent.EXAMPLES`.

## Not in this product

Multitrack timelines, keyframes, effect libraries, gradient text, glass decoration, side-stripe cards, and eyebrow labels above headings.
