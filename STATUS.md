# Cut! status (1 Dec 2026, afternoon)

This file covers the critical fixes for the final demonstration, what has been verified and where, and what's left. Setup and the full command list are in [README.md](README.md). The design system is in [DESIGN.md](DESIGN.md).

## Ready to post: the final pass

**Backboard.io is used again whenever a key is set.**
- **What changed.** At the hackathon, Backboard answered everything as soon as `BACKBOARD_API_KEY` was in `backend/.env`. A later privacy change made it answer only if `CUT_LLM=backboard` was also set. Now the default, `CUT_LLM=auto`, means: Backboard if its key is set, else OpenAI if that key is set, else the local keyword matcher.
- **What Backboard does:**
  - "remove the part about …" and "start with the part where …";
  - punchlines;
  - the post writer;
  - the opening line of a short;
  - the editing-style memory.
- **Transcription stays local** even with a key, because clean filler cuts need its exact word timings. `CUT_TRANSCRIBER=backboard` still switches it, if you ever want that.
- **Failures.** If Backboard can't be reached, the local matcher answers and the log says why (status only; the key is never logged).
- **Checking it.** `GET /api/health` now reports `"llm": "backboard"` or `"local"`.
- **Your PC has no `backend/.env` yet,** so it currently answers locally. The request format matches Backboard's documented `POST /threads/messages` with an `X-API-Key` header. It is unit-tested, but not yet against the live service.
- **Tests stay offline** (`tests/conftest.py` forces `CUT_LLM=local`), even on a computer with a key.
- **`.env.example` fixed:** copied as-is, its origins line used to block the studio on port 8000. It now includes 8000.

**Obsolete files removed:**
- `samples/e2e.py`, `samples/e2e2.py`: hackathon scripts with a teammate's hard-coded path and an endpoint that no longer exists.
- `samples/v.wav`: an unreferenced audio file (media doesn't belong in the repo).
- `backend/requirements-local.txt`: "kept for old instructions"; `requirements.txt` has it all.
- `scripts/stress.py` and `backend/cut/savings.py`: the stress script no longer ran (it crashed on the current backend). It priced Cut! against modelled hand-editing times, which the product doesn't claim. These two were never committed.
- **Already gone from the working tree** (deleted earlier): `Mascot.tsx`, `DemoReel.tsx`, `confetti.ts`, `phrases.ts`.

**Kept out of the repo, not deleted** (`.gitignore`):
- your local AI-assistant and design tooling (`.claude/`, `.agents/`, `.impeccable/`, `.playwright/`, `skills-lock.json`);
- `.claude/settings.local.json`;
- `.skill-quarantine/` (the Taste skill that was flagged unsafe);
- `backend/logs/`.

**Kept on purpose:**
- `Cut_Video_Editor_Product_Spec.md`: the team's original spec. Parts are out of date; README and STATUS are current.
- `voiceos-integration/start.sh`: an optional launcher outside VoiceOS.


**The demo take, refined (22.9 s, filmed on a phone).** In the demo recording, Cut! showed "0 filler words" and made it 16.7 s. Played back, the "um" after "my name is" was still there: the old build heard "is, um, [name]" in its own result. The build now on your PC, run here on the audio of that take:

| | Before (your demo) | Now |
|---|---|---|
| Length | 22.9 → 16.7 s | 22.9 → **15.2 s** |
| Hesitations removed | 0 found; the "um" stayed audible | **2**: the "um" after "my name is", and an "uhh" before "You just say" |
| What the edited audio says, re-transcribed | "Hi, my name is, um, [name] and we're introducing Cut, …" | "Hi, my name is [name], and we're introducing Cut, a voice-first video editor that takes raw footage, and it turns it into a polished video. You just say what you want, and it turns it into a finished video, and edits it." |
| Pause after the removed "um" | n/a (never removed) | 0.35 s (it had been 0.44 s, left untrimmed beside the cut) |
| Voiced speech cut outside hesitations | | 0.00 s |

**What changed for this:**
- **The "um" was missed:** your PC's transcript was made from MP3 audio, 33 ms late, by the older build. From the exact WAV audio the model hears "um" there. Older transcripts are redone automatically when the clip is reopened.
- **Its end was early:** Whisper ended the "um" while it was still fading, and it isn't one steady sound, so the held-sound check didn't cover it. Whisper's own fillers now keep their whole fade, but only when it fades into a pause, never into the next word.
- **Pauses felt longer than intended:** the silent margin kept next to words wasn't counted. The pause left after a cut is now the target as heard. This adds no jumps: whether a pause is worth a cut is decided as before.
- **The filler check gave different answers on different runs:** the second listen fell back to random sampling when unsure, so a hesitation could be caught one run and missed the next. It is now deterministic (temperature 0, beam of 3). On the test set: recall 100%, 86.5% removed completely, worst leftover 80 ms (was 100 ms), same 2 damaged words.

The demo request now runs as one job, with no export and no manual steps:

> "Open Cut, import my latest video from Downloads, remove pauses and filler words, smooth the cuts and add yellow captions."

In the cloud workspace, with the request sent the way the VoiceOS hook sends it, on a copy of CutFootageRaw.mp4 placed in a Downloads folder:
- **Acknowledged:** VoiceOS got "On it: …" 6–14 ms after the backend had created the job.
- **Studio:** the studio tab had been hidden behind another tab. A new one opened and showed each step live. The hidden tab stepped aside.
- **Video identified:** "Opened CutFootageRaw.mp4 from Downloads", ahead of a newer clip in Videos.
- **Fillers and pauses:** all 4 fillers removed, 4 pauses shortened, 0:19.1 → 0:13.6.
- **Smooth cuts:** 5 joins.
- **Captions:** white words, with the spoken word highlighted in yellow.
- **Timing:** done in 27.6 s on 2 cloud cores, transcription included.
- **Afterwards:** it played in the studio straight away, and a spoken notification said it was finished.

**Not yet run on your PC.** The device bridge wasn't connected, so the new code hasn't been copied there yet. See "Not yet verified".

## Critical fixes for the demo

**1. Combined requests were refused because of an ordinary word (`backend/cut/intent.py`)**
- **Root cause.** In "add yellow captions", the caption-colour rule took "yellow captions" and left "add" on its own. Any leftover word that isn't glue blocks the whole request, so the parser said "I didn't understand 'add'". The same parser serves typing, the studio mic (`/api/voice`) and VoiceOS (`/api/say`), so all three failed.
- **Fix, without hardcoding the sentence:**
  - **Generic verbs** ("add", "apply", "put", "use", "import", "open"…) are fine once their object was understood. With anything else left over they're quoted back whole ("add background music").
  - **The app's name** in front ("Open Cut,", "In Cut,", "Use Cut to…", "Okay, open Cut!") is understood. "Open Cut" on its own just opens the studio.
  - **Captions** are one rule: verb, describing words, colour, noun, and an optional colour clause ("captions in yellow", "highlighted in yellow", "with a yellow highlight").
  - **What ASR does to speech:**
    - punctuation, full stops between clauses, dashes and semicolons;
    - "&";
    - "down loads";
    - "filter words" for "filler words";
    - a stray "um" inside the request;
    - lists with commas ("the ums, uhs and pauses").
  - **Unsupported parts still block everything:** "add background music", "a sparkle effect", "send it to my mom", "a logo". Nothing changes, and the reply names the part.
- **Tests:** the demo request plus 24 natural rewordings, 5 unsupported requests, 10 video-source phrasings, 8 caption-colour phrasings, and "Open Cut" on its own.
- **"Yellow captions" means the yellow highlight.** You asked for yellow-highlighted captions, which is the look creators mean: white words with the spoken word in yellow. "Yellow text" or "change the captions to yellow" still colours all the words.

**2. Which video "latest" means (`backend/cut/library.py`, `orchestrate.py`)**
- **Latest downloaded video** ("from Downloads", "the video I just downloaded", "my latest download"): the newest *finished* video in Downloads and one level of subfolders.
  - "Newest" is by when the file arrived. On Windows a copied or downloaded file keeps its old "modified" date, so the creation time counts too.
  - Half-downloaded files (`.crdownload`, Firefox `.part` placeholders, empty files) are skipped.
  - On Windows, Downloads is read from where Windows says it is, even if it was moved.
- **Latest recording** (no folder named): your newest own recording or dropped-in clip, as before. Downloads is still excluded unless nothing else exists.
- **Latest imported clip:** the newest clip Cut! already has.
- **Current video** ("this video", "the current video"): no opening step.
- **A folder said out loud** ("from my Desktop", "from my Videos folder") overrides the defaults and `CUT_LIBRARY_DIRS`. Only well-known folders are allowed, never an arbitrary path.

**3. Studio opens on its own, and "processing" only after a real job (`voiceos-integration/server.ts`, `backend/main.py`, `web/lib/useCut.ts`)**
- **Real acknowledgement.** The hook sends the words with `wait: false`. The backend parses every part and creates the job, then answers with its id. Only then does VoiceOS say "On it: …". If any part isn't understood, VoiceOS says nothing on Cut!'s behalf and the agent gets the request.
- **The studio comes on screen** unless a studio tab is already visible.
  - The page now reports whether it's on screen.
  - A tab hidden behind Wordle doesn't count, so a fresh tab opens in front.
  - The hidden one disconnects and pauses itself, so commands and playback happen in one tab. It reconnects when you go back to it.
  - A tab opened mid-request shows that request's steps.
- **The selected video is named on screen:** "Opened CutFootageRaw.mp4 from Downloads". A failed step shows its reason in the checklist.
- **Completion notification, export or not.** The VoiceOS server follows the job (`GET /api/jobs/<id>`) and says, aloud, either:
  - "Cut! finished editing CutFootageRaw.mp4 in 28 seconds. Press play in Cut! to watch it.", or
  - "Cut! couldn't finish … <the real reason>".
  - Exports still get their "ready" notification with Show in folder / Play it.
- **The `direct` tool** (when the agent handles a request) works the same way. The studio opens as soon as the job is accepted, not when it's over.

**4. Diagnostic logging (`backend/logs/cut.log`)**
- **What's recorded:**
  - every request, and where it came from (typed, mic, hook, tool);
  - how it was parsed, and the parts not understood;
  - the job id;
  - the video picked and from which folder;
  - each step's state and message, with the total time;
  - why a request was refused or a job failed.
- **Where it stays.** On your computer only, rotated at 1 MB, never served over HTTP. File names only, no folders.

**5. Filler starts and ends (your "the end or start of it still stays")**
- **The start.** A hesitation's start is found where the previous word meets its glide-in: the deepest dip in loudness up to 0.17 s before the held sound, or a pause up to 0.35 s before it. That start is checked by decoding again.
- **The end.** It follows the fade until it drops below the floor, stopping where a new sound rises.
- **Audio offset.** The analysis audio is now WAV, not MP3. On your PC the MP3 ran 33 ms late against the picture (the Windows MP3 encoder's delay), so every cut landed late.
- **Older transcripts** are redone once with the exact audio, in the background, when a clip is reopened.

## Verified, and where

**Cloud workspace (2 CPU cores, Linux, headless Chrome):**

| Check | Result |
|---|---|
| Backend tests | 195 passed (was 129 yesterday morning) |
| VoiceOS checks (`bun test`, `verify.ts` against a mock backend) | all passed, including the demo request from Wordle (edit only) and the "finished editing" notification |
| TypeScript (web, VoiceOS) and the production build | pass |
| The demo request through the real hook code, live backend | handled in 11–14 ms. "On it: open latest video from downloads, remove pauses and filler words, smooth the cuts, add captions (yellow highlight)." Then the spoken "finished" notification. |
| Same, with Downloads empty | spoken: "Cut! couldn't finish your video. Open latest video from Downloads failed: I found no videos in your Downloads folder." |
| Same, plus "add background music" | not claimed by the hook; handed to the VoiceOS agent with the open edit as context; nothing changed |
| Browser: hidden studio tab, request, new tab | hidden tab reported hidden. New tab showed the steps live, then "Done in 27.6s. Press play to watch it." Video played (3.4 s in after 2.5 s). No page errors. Hidden tab disconnected and reconnected when shown. |
| Filler edges on CutFootageRaw (WAV analysis) | all 4 fillers removed with nothing left. The kept audio re-transcribes as "Hi, my name is [name], and today we're introducing Cut. It's a free voice first video editor that turns your raw recordings…". "That" is kept. |
| Filler set (37 hesitations, 7 glued to words, spliced into two clean voices) | recall 100%, glued 7/7, 84% removed completely (≤40 ms left), median left 30 ms, worst 100 ms. 2 words damaged, both at one glued "an-uh" join (see Limitations). |

### Verified earlier today

**On your real recordings** (CutFootageRaw audio, your Hazard_done export, here in the cloud workspace, 2 CPU cores):

| Test | Before | Now |
|---|---|---|
| Fillers removed on CutFootageRaw (4 marked by me) | 2 of 4 fully removed; the "uhhh" wasn't removed at all | 4 of 4 |
| 44 real hesitations, 9 of them glued to words: your 4, spliced into your clean speech and into a public-domain JFK clip at known places | recall 23% (10/44), glued 0/9 | **recall 100% (44/44), glued 9/9** |
| Precision (fillers that were real) | 100% | 100% |
| Words of clean speech damaged by the clean-up | 4 | **0** |
| Jump cuts on CutFootageRaw (natural pacing) | 9 | **4** (5 in the full run with its own transcript) |
| Voiced audio cut outside hesitations | 0.09 s | **0.00 s** |
| Extra time for the filler check | — | 25 s on top of 53 s of transcription for 357 s of audio here: about 0.07 s per second of audio, or +45% transcription time on these 2 cores. One extra decode (about 1 s) on CutFootageRaw. |
| The full demo sentence on CutFootageRaw | — | done in 37–40 s here (transcribe 10 s, export 17.5 s), 1080×1920 H.264 + AAC, checked |

**Preview, measured in a visible browser:**
- Frames are 33 ms apart, but each join holds for 50–99 ms, so 1–2 frames are dropped per join.
- No audio or picture from removed parts plays, apart from the single frame that straddles each boundary.

**Automated:**
- 126 backend tests (was 87); new suites for pacing, hesitation recovery, progress and cancel, the demo sentence and the styles.
- VoiceOS checker: all passed.
- TypeScript and the production build pass.

**Design review:**
- An independent reviewer that hadn't seen the code scored the UI 27/40 on the Impeccable rubric. The fixes above came from its list.
- Impeccable's detector:
  - Studio, desktop: 0 findings.
  - Studio, mobile: 1 warning. The caption preview is under 11 px in a tiny phone-width frame. It's a faithful scale preview, so I left it.
  - Landing: 3 advisory notes (a short last line, a card inside a card, striped pause chips).


## Not yet verified

1. **The new build running on your PC.** The code and rebuilt studio are copied there (checked by file hash), but the backend that's running started before that, so it still runs the old code until `scripts\dev.ps1` is restarted.
2. **VoiceOS with your voice.** The transcript hook calling the new code needs the integration reinstalled (`bun install-voiceos.ts`) and the app switched off and on.
3. **Your Downloads.** Which file is newest there decides what opens. If another video there is newer than your demo clip, that one opens. Put the demo clip in Downloads last (or download it again) before rehearsing.
4. **Physical microphone, offline run, `small.en` benchmark, 60-second rehearsal.**

## Launching for the demo (PowerShell)

```powershell
cd <the repo folder>
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1        # backend :8000 + studio :3000; leave this window open
# once, after this update, in a second window:
cd voiceos-integration
bun install-voiceos.ts                                          # then VoiceOS → Apps → My Apps: switch Cut! off and on
```

The `-ExecutionPolicy Bypass` applies only to that one process; nothing system-wide changes.

## Earlier today

**1. Missed filler words (P0)**
- **Root cause.** Whisper's beam search prefers fluent text. In your take it gave the word after "my name is" a 1.38 s span that swallowed the "uhhh", so nothing marked it and nothing cut it. Whisper also ends its own "um"s early, which leaves fragments.
- **Fix: `cut/fillers.py`, a second look after transcription.**
  - It finds sounds held steady and voiced for at least 0.25 s; real words change sound every few hundredths of a second.
  - It asks the same local model what each stretch says on its own. Only a pure "uh/um/ahh/hmm" becomes a filler.
  - A hesitation that runs straight into the next word is split where the sound changes.
  - Whisper's own fillers are stretched to cover the whole held sound.
  - It never deletes or renames a word.
  - No new model or dependency.
- **Ruled out:**
  - **VAD:** on or off, Whisper still merged the "uhhh" into the next word.
  - **A shorter prompt:** same result.
  - **Greedy decoding, a different prompt, or hotwords:** each found the "uhhh" but misheard your name and broke the word timings.
  - **whisper-timestamped:** licensed AGPL-3.0 and needs PyTorch.
  - **CrisperWhisper:** non-commercial licence (CC BY-NC 4.0), and too large for CPU.

**2. Rough, jumpy cuts (P0)**
- **Pauses are found in the audio** (`cut/pacing.py`), not from Whisper's word times, which can be off by half a second.
- **Pauses are shortened, not deleted.** Each is shortened to a length that depends on where it falls: about 0.42 s between sentences, 0.26 s at a comma or a removed hesitation, 0.16 s between words. The kept pause is split 55/45 around the cut.
- **One cut per hesitation.** A hesitation and the pause beside it go in a single cut, not two jumps a moment apart.
- **No cut worth less than its jump.** A trim saving under 0.25 s isn't made.
- **Breaths and clicks** alone in a pause count as part of the pause.
- **Voiced sound is never cut** outside a hesitation.
- **Three styles,** each deterministic and tested: natural (default), fast (pauses × 0.6) and relaxed (× 1.5).
  - Fast: "Make the video more energetic".
  - Relaxed: "Use relaxed pacing".
  - Back to natural: "Make the pacing natural".
  - A step more relaxed: "Make the pacing more natural", "Don't cut it so aggressively", "Keep my natural pauses".
- **"Smooth the cuts"** alternates the framing at each cut (full, then 8% tighter), so a join reads as a change of shot. The preview shows it exactly.
  - A 0.1 s cross-dissolve was built first and dropped: it double-exposed your face.
  - Hard cuts stay the default. "Use hard cuts" goes back to them.
- **No "UH" flash.** Captions no longer show for a frame at a removed hesitation.

**3. Real progress (P1)**
- **Transcription** reports how far the model has got through the audio.
- **Exports** report from ffmpeg's own counter of what it has written.
- **Display:** label, bar, "42% · 7s so far · about 9s left (estimate)".
- **No made-up numbers.** Steps that can't be measured show an indeterminate bar. It never reads 100% before the file has passed its check.
- **Stop** cancels an export and deletes the partial file.

**4. "Latest recording"**
- **The problem.** Your VoiceOS request opened an unrelated recording from Downloads, because its file name contained "Recording" and the clip you had dropped into the studio wasn't a candidate.
- **Now "latest" means:** the newest of your own recordings (Videos, Desktop, Pictures/Camera Roll, OneDrive) and clips dropped into the studio. Downloads counts only if nothing else exists.
- **"Recording" is no longer read as part of a file name.** The opened file's name and folder are shown in the reply.

**5. The full demo sentence and other phrasings**
- **The full demo sentence** parses into one plan. Each part is a tested phrase.
- **No more misreads as a file name.** A sentence naming several actions is never read as "open" plus a file name; before, the whole sentence was treated as one.
- **"Preserve the original resolution"** conflicts with a platform crop. If both are asked for, Cut! asks rather than guessing.

**6. Branding and UI fixes from the independent review**
- Your name is gone from the landing page and code comments. The illustration now reads "Today, we're, uhhh, introducing Cut! A free, ummm, voice-first video editor that, uhh, turns raw recordings into polished content."
- **Captions match the file.** The preview now sizes captions exactly as the exporter does: one line, the same size.
- **Examples don't run on their own.** The example under the command bar and the "What you can say" list now fill the command bar, and Enter runs it. Before, one click opened, edited and exported.
- **Exports are named after the recording:** `CutFootageRaw-edit-20261130-121957.mp4`, not `original-….mp4`.
- **New clip** is a real button, so Tab reaches it.
- **Errors say what to try next.** "Backend unreachable" now says how to start Cut!.
- **Unedited clips** show "0:19.1", not "0:19.1 → 0:19.1".
- **A request started elsewhere** (VoiceOS, or before the editor opened) keeps its checklist and result on screen.
- **The paused-video hint** is a small chip in the corner, not over your face.

## Limitations and risks

- **Glued vowel-to-vowel hesitations can take a little of the word before.** In the spliced set, "an-uh" lost about 0.1 s of "an". It's the one case where the dip before the hesitation sat inside the previous word. Your own take is unaffected. Tightening the rule would leave the start of your own "uhhh"s behind again, which is what you asked to fix.
- **"Latest downloaded" is the newest *video file* in Downloads,** whatever it is. It can't tell your demo clip from another download.
- **A second studio tab** opens when the first is hidden behind another tab. The hidden one steps aside, but you'll see two Cut! tabs in the strip.

- **The filler test set is small and was used for tuning.** One speaker's 4 hesitations, spliced 44 times, plus one real take. A second real take with fresh hesitations is the honest test. Your camera recording will be that.
- **Undetected hesitations:** shorter than 0.25 s, or ones that don't hold one steady sound (a quick "uh" or a stammer). Whisper still catches some of those.
- **Smooth cuts crop 8%** on alternate shots. With an off-centre subject the tighter shot is centred, not on the face.
- **Preview** drops 1–2 frames at each join; the export doesn't. A double-buffered preview would fix it.
- **Mobile layout:** a portrait clip shows small at 390 px.
- **Not yet done:** transcript keyboard navigation, and merging History/Activity into one view.
- **Pacing changes cuts:** the clean-up now cuts differently from earlier exports. Re-running it on an old project replaces its previous clean-up (one undo step).

## New dependencies and downloads

- **None in Cut!.**
- **For testing only, not in the repo:** a public-domain JFK clip from faster-whisper's GitHub test data.
