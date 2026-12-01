"""What did the creator ask for? Text in, a validated list of command steps out.

One small, deterministic parser for every input path: typed text, the local
microphone and VoiceOS. No language model is involved, so it is free, private
and predictable. Two layers:

  1. Single commands ("undo", "cut at 22 seconds", "export for TikTok").
  2. Compound requests ("Clean up my latest recording, remove the pauses and
     filler words, add captions and export it"), found by spotting the actions
     in the sentence. If any part of the sentence isn't understood, nothing runs
     and the reply says which part, so an edit is never silently substituted.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

# --------------------------------------------------------------------------- normalising

_ONES = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
         "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
         "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19}
_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80,
         "ninety": 90}
_NUM_RE = re.compile(r"\b(?:(" + "|".join(_TENS) + r")(?:[ -](" + "|".join(k for k in _ONES if _ONES[k] < 10 and k != "zero")
                     + r"))?|(" + "|".join(_ONES) + r"))\b")


def digits(text: str) -> str:
    """'twenty two seconds' -> '22 seconds' (ASR usually writes digits already)."""
    def sub(m: re.Match) -> str:
        if m.group(1):
            return str(_TENS[m.group(1)] + (_ONES[m.group(2)] if m.group(2) else 0))
        return str(_ONES[m.group(3)])
    return _NUM_RE.sub(sub, text)


def normalize(text: str) -> str:
    t = text.strip().lower()
    t = t.replace("’", "'").replace("&", " and ").replace("tik tok", "tiktok").replace("sub titles", "subtitles")
    t = re.sub(r"[“”\"]", "", t).replace("down loads", "downloads").replace("down load", "download")
    t = re.sub(r"(?<=[a-z])-(?=[a-z])", " ", t)  # "yellow-highlighted", "word-by-word"
    t = re.sub(r"\s*(?:;|:(?=\s)|\s[-–—]+\s)\s*", ", ", t)  # clause breaks ASR writes; 1:15 survives
    t = re.sub(r"^(?:(?:hey|ok|okay) cut[!,.]*\s+|cut[!,.]+\s+)", "", t)  # "Hey Cut, ..." / "Cut! clean this up"
    t = digits(t)
    t = re.sub(r"[.!?]+(?=\s|$)", "", t)  # sentence marks only: 0:12.5 and 22.5 survive
    t = re.sub(r"\s*,\s*", ", ", t)
    return re.sub(r"\s+", " ", t).strip(" ,")


# --------------------------------------------------------------------------- plan types

@dataclass
class Step:
    name: str
    args: dict = field(default_factory=dict)
    label: str = ""


@dataclass
class Plan:
    text: str
    steps: list[Step] = field(default_factory=list)
    unknown: list[str] = field(default_factory=list)
    compound: bool = False

    @property
    def ok(self) -> bool:
        return bool(self.steps) and not self.unknown

    def describe(self) -> str:
        return ", ".join(s.label for s in self.steps)


# --------------------------------------------------------------------------- single commands

TIME = r"\d+(?::\d{1,2})?(?:\.\d+)?(?: ?(?:seconds?|secs?|s))?"
PLATFORM = {"tiktok": "tiktok", "reels": "reels", "reel": "reels", "instagram": "reels", "shorts": "shorts",
            "youtube shorts": "shorts", "youtube": "youtube"}
COLORS = "red|yellow|white|green|blue|pink|purple|orange|black|cyan"


def _short(m, seconds_group=1, kind_group=2):
    kind = {"tiktok": "tiktok", "reel": "reels", "short": "shorts"}.get(m.group(kind_group), "tiktok")
    return Step("make_short", {"video": "latest", "seconds": int(m.group(seconds_group)) if m.group(seconds_group) else 30,
                               "platforms": [kind]}, "Make a short")


SINGLE: list[tuple[str, object]] = [
    (r"(?:show|list) (?:me )?my videos", lambda m: Step("list_videos", {}, "List videos")),
    (r"(?:show|find) (?:me )?my videos (?:about|from) (.+)", lambda m: Step("list_videos", {"query": m.group(1)}, "Find videos")),
    (r"(?:open|start) with the (?:part|bit|line|moment) (?:about|where i (?:talk about|explain|mention|say)) (.+)",
     lambda m: Step("make_hook", {"query": m.group(1)}, "Pick the opening")),
    (r"make the (?:part|bit|line) about (.+) the hook", lambda m: Step("make_hook", {"query": m.group(1)}, "Pick the opening")),
    (r"make (?:this|that) the hook", lambda m: Step("make_hook", {}, "Pick the opening")),
    (r"open (?:number |video )?(\d+)", lambda m: Step("open_video", {"number": int(m.group(1))}, "Open video")),
    (r"open (https?://\S+)", lambda m: Step("open_url", {"url": m.group(1)}, "Open link")),
    (r"open (?:my |the )?(?:latest|newest|last|most recent) (?:recording|video|clip|take)",
     lambda m: Step("open_video", {"query": "latest"}, "Open latest recording")),
    (r"open (.+)", lambda m: Step("open_video", {"query": m.group(1)}, "Open video")),
    (r"next sentence", lambda m: Step("focus", {"target": "sentence", "move": "next"}, "Next sentence")),
    (r"previous sentence", lambda m: Step("focus", {"target": "sentence", "move": "previous"}, "Previous sentence")),
    (r"(?:select|focus) this", lambda m: Step("focus", {"target": "sentence", "move": "here"}, "Select")),
    (r"clear focus|deselect", lambda m: Step("focus", {"move": "clear"}, "Clear selection")),
    (r"(?:select|focus)(?: on)? sentence (\d+)", lambda m: Step("focus", {"target": "sentence", "number": int(m.group(1))}, "Select sentence")),
    (r"(?:select|focus)(?: on)? clip (\d+)", lambda m: Step("focus", {"target": "clip", "number": int(m.group(1))}, "Select clip")),
    (r"(?:select|focus)(?: on)? the word (.+)", lambda m: Step("focus", {"target": "word", "query": m.group(1)}, "Select word")),
    (r"remove from (\S+) to (\S+)", lambda m: Step("remove_range", {"start": m.group(1), "end": m.group(2)}, "Remove range")),
    (r"keep sentences ([\d ,and]+)", lambda m: Step("keep_sentences", {"numbers": [int(x) for x in re.findall(r"\d+", m.group(1))]}, "Keep sentences")),
    (r"(?:turn|make) (?:my )?(?:latest|newest|last) (?:recording|video|clip) into an? (?:(\d+)[- ]second )?(tiktok|reel|short)s?", _short),
    (r"make an? (?:(\d+)[- ]second )?(tiktok|reel|short) from my (?:latest|newest|last) (?:recording|video|clip)", _short),
    (r"punch in on the key points|zoom in on the (?:punchlines|key points|important parts)|make it more dynamic",
     lambda m: Step("punch_in", {}, "Punch in on key points")),
    (r"write the (?:caption|post|description)|give me hashtags", lambda m: Step("write_post", {"platform": "tiktok"}, "Write the post")),
    (r"(?:edit (?:it|this) for me|make (?:it|this) viral)", lambda m: Step("autopilot", {}, "Autopilot")),
    (r"(?:make )?a (\d+) second short", lambda m: Step("autopilot", {"seconds": int(m.group(1))}, "Autopilot")),
    (r"show (?:me )?the export", lambda m: Step("show_export", {}, "Show export")),
    # Exact times are absolute: "cut at 22 seconds" cuts at 0:22, wherever the video is.
    (r"(?:go|jump|skip) to (?:the )?(start|beginning|" + TIME + ")",
     lambda m: Step("seek", {"time": "0" if m.group(1) in ("start", "beginning") else m.group(1)}, "Go to")),
    (r"(?:cut|split|add a cut) at (" + TIME + ")", lambda m: Step("cut_here", {"at": m.group(1)}, "Cut")),
    (r"(?:zoom|zoom in|punch in) at (" + TIME + ")", lambda m: Step("zoom_here", {"at": m.group(1)}, "Zoom")),
    (r"play|action|roll it", lambda m: Step("playback", {"action": "play"}, "Play")),
    (r"pause|stop", lambda m: Step("playback", {"action": "pause"}, "Pause")),
    (r"from the top|restart", lambda m: Step("playback", {"action": "restart"}, "From the top")),
    (r"cut|cut here|split", lambda m: Step("cut_here", {}, "Cut")),
    (r"zoom|zoom here|zoom in", lambda m: Step("zoom_here", {}, "Zoom")),
    (r"slow[- ]?mo(?: this)?", lambda m: Step("slowmo_here", {}, "Slow-mo")),
    (r"speed (?:this|it) up", lambda m: Step("speed_clip", {"rate": 1.5}, "Speed up")),
    (r"mark(?: this)?", lambda m: Step("mark_here", {}, "Mark")),
    (r"delete(?: this)?(?: part)?", lambda m: Step("delete_here", {}, "Delete")),
    (r"caption (.+) here", lambda m: Step("caption_here", {"text": m.group(1)}, "Caption")),
    (r"(bigger|smaller)", lambda m: Step("edit_caption", {"size": m.group(1)}, "Caption size")),
    (r"make (?:this|it) (" + COLORS + ")", lambda m: Step("edit_caption", {"color": m.group(1)}, "Caption colour")),
    (r"(earlier|later)", lambda m: Step("nudge_last", {"direction": m.group(1)}, "Nudge")),
    (r"undo(?: that| it| the last (?:change|edit)| that last (?:change|edit))?", lambda m: Step("undo", {}, "Undo")),
    (r"redo(?: that| it)?", lambda m: Step("redo", {}, "Redo")),
    (r"find (?:where i talk about |where i mention |the part about )?(.+)", lambda m: Step("find", {"query": m.group(1)}, "Find")),
    (r"save (?:my )?style", lambda m: Step("save_style", {"name": "usual"}, "Save style")),
    (r"do my usual|edit it in my usual style", lambda m: Step("apply_style", {"name": "usual"}, "My usual style")),
    (r"status|how long is it(?: now)?", lambda m: Step("status", {}, "Status")),
]
SINGLE_RE = [(re.compile(r"^(?:" + pat + r")$"), build) for pat, build in SINGLE]


def _single(text: str) -> Step | None:
    for variant in (text, text.replace(",", "")):
        for rx, build in SINGLE_RE:
            m = rx.match(variant)
            if m:
                return build(m)
    return None


# --------------------------------------------------------------------------- compound requests

# Words that carry no instruction of their own once the actions are taken out.
GLUE = set("""
a an the and then also plus please can could would will you i i'd i'm like want to me for it this that my
just now ok okay hey so all of with go ahead lets let's let us thanks thank video clip recording take
footage edit editing do make sure finally after afterwards first next too as well be by
in on up out at into onto from some yeah right alright um umm uh uhh uhm er erm hmm ah oh
""".split())

# Generic verbs ("add", "apply", "import") are fine left over once their object was understood
# ("add yellow captions": the captions are the instruction). With anything else left over they
# stay in the reply, so "add music" is quoted back whole.
VERBS = set("""
add apply put use give set turn import open load grab get bring pull have need should run create generate
fix process start show include
""".split())

_OBJ = r"(?:the|all|my|any|those|these|long|longer|awkward|silent|dead|of|and|filler|fillers|words?|pauses?|" \
       r"silences?|gaps?|air|ums?|uhs?|umms?|uhms?|ahs?|hesitations?|stumbles?|stutters?|bits?|spaces?|breaks?|" \
       r"parts?|sections?|moments?|filter(?= words?))(?![a-z'])"
_KEY = r"(?:fillers?|ums?|uhs?|umms?|uhms?|ahs?|hesitations?|stumbles?|stutters?|pauses?|silences?|silent|gaps?|air|" \
       r"spaces?|breaks?|filter(?= words?))(?![a-z'])"
# Where the video comes from: "import my latest video from Downloads", "the clip I just recorded".
_OPENV = r"(?:open|load|grab|take|use|edit|import|bring in|pull in|pull up|get|fetch|add|upload|on|work on|find|pick)"
_LATEST = r"(?:latest|newest|last|most recent|recent|new|freshest)"
_KIND = r"(?:downloaded|imported|uploaded|recorded|saved)"
_NOUN = r"(?:recordings?|videos?|clips?|takes?|uploads?|downloads?|files?|footage|vids?|mp4s?|movies?)"
_I_DID = r"(?:\s+(?:that\s+)?i\s+(?:just\s+)?(?:downloaded|recorded|imported|uploaded|saved|made|filmed|shot|added))"
_FOLDER = r"(?:downloads?|desktop|documents|videos|movies|pictures|photos|camera roll|onedrive)"
_FROM = r"(?:\s+(?:from|in|out of|inside|on|off)\s+(?:my\s+|the\s+)?" + _FOLDER + r"(?:\s+(?:folder|directory))?)"
# Captions: a verb, any describing words, the noun, and an optional colour clause.
_CAPN = r"(?:captions?|subtitles?|subs)"
_CAP_ADD = (r"add|turn on|put on|put in|put|burn in|burn|include|with|show|enable|give it|give the video|apply|use|"
            r"generate|create|throw on|throw in|slap on|stick on")
_CAP_MOD = (r"auto(?:matic)?|animated|word by word|big|bigger|bold|nice|clean|on screen|burned in|burnt in|dynamic|"
            r"pop(?:ping)?|tiktok style|karaoke|highlighted|highlight|colou?red|and|" + COLORS)
_CAP_TAIL = (r"(?:\s+(?:in|with|using)\s+(?:a\s+|the\s+)?(?:bold\s+)?(?:" + COLORS + r")"
             r"(?:\s+(?:word\s+)?(?:highlights?|highlighting|text|words?|font))?"
             r"|\s+with\s+(?:a\s+)?(?:word\s+)?highlight(?:s|ing)?\s+in\s+(?:" + COLORS + r")"
             r"|\s+(?:highlighted|highlighting)\s+in\s+(?:" + COLORS + r")"
             r"|\s+(?:that\s+)?(?:are|is)\s+(?:" + COLORS + r"))")
_ACTION = r"(?:add|remove|cut|delete|export|render|clean|tidy|make|turn|zoom|punch|start|open|keep|change|put|then)"
_UNTIL = r"(?=\s*(?:,|$)|\s+(?:and\s+)?(?:then\s+)?" + _ACTION + r"\b)"

SPOTS: list[tuple[str, str]] = [
    ("open_latest", r"\b(?:" + _OPENV + r"\s+)?(?:(?:my|the|a)\s+)?" + _LATEST + r"\s+(?:" + _KIND + r"\s+)?"
                    + _NOUN + _I_DID + r"?" + _FROM + r"?\b"
                    r"|\b(?:" + _OPENV + r"\s+)?(?:my|the|a)\s+(?:" + _NOUN + r"|one)" + _I_DID + _FROM + r"?\b"
                    r"|\b" + _OPENV + r"\s+(?:my|the|a)\s+" + _NOUN + _FROM + r"\b"
                    r"|\b(?:" + _OPENV + r"\s+)?(?:my|the)\s+" + _LATEST + r"\s+(?:download|import|upload)\b"),
    ("current", r"\b(?:the |this )(?:current|open|opened|loaded)\s+(?:video|clip|recording|project|one)\b"),
    ("cleanup", r"\b(?:clean(?:ing)?|tidy(?:ing)?) (?:it |this |that |the video |the clip |the recording |everything )?up\b"
                r"|\bclean (?:it|this|that) (?:up )?(?:for me)?\b|\bpolish (?:it|this)\b"),
    ("captions_off", r"\b(?:remove|turn off|hide|drop|no) (?:the )?(?:captions?|subtitles?)\b"),
    ("remove_part", r"\b(?:remove|cut|delete|drop|take out|skip) (?:the )?(?:part|bit|section|line|sentence) "
                    r"(?:where i|about|when i|that)\s+(.+?)" + _UNTIL),
    ("hook", r"\b(?:start|open|begin) with the (?:part|bit|line|moment) (?:about|where i (?:talk about|explain|mention|say)|where)"
             r"\s+(.+?)" + _UNTIL),
    ("remove_obj", r"\b(?:remove|cut out|cut|delete|take out|get rid of|strip(?: out)?|trim(?: out)?|drop|lose|clean out|kill)"
                   r"((?:,?\s+" + _OBJ + r")*?\s+" + _KEY + r"(?:,?\s+" + _OBJ + r")*)"),
    ("relax", r"\b(?:make )?(?:the )?(?:cuts?|pacing|edit|editing) (?:feel |sound )?(?:less aggressive(?:ly)?|more natural)\b"
              r"|\bkeep (?:the |my )?natural pauses\b|\bdon'?t cut (?:it |this |the video )?(?:so|too) (?:aggressive(?:ly)?|much|hard)\b"
              r"|\b(?:less aggressive|more natural)\b"),
    ("tighten", r"\b(?:make )?(?:the )?cuts? (?:more aggressive|tighter)\b|\btighten (?:it|this|the pacing) up\b"
                r"|\b(?:more aggressive|tighter pacing)\b"),
    # Absolute pacing styles: natural (the default), fast, relaxed.
    ("pace", r"\b(?:make |set |keep |use )?(?:the )?(?:pacing|pace|rhythm) (?:to |at )?(natural|normal|relaxed|slow|slower|fast|faster|snappy|snappier|tight)\b"
             r"|\b(?:use |with )?(?:a |the )?(natural|relaxed|fast|snappy) (?:pacing|pace|style|edit)\b"
             r"|\bmake (?:it|this|the video|the edit) (?:more )?(energetic|snappy|snappier|punchy|punchier|faster)\b"),
    ("smooth", r"\bsmooth(?:en)? (?:out )?(?:the |all the |my |those )?(?:jump )?(?:cuts?|edits?|transitions?|jumps?)\b"
               r"|\bmake (?:the |my )?(?:jump )?(?:cuts?|transitions?|edits?) (?:smoother|smooth|less jumpy|less jarring)\b"
               r"|\bsmoother (?:cuts?|transitions?)\b"),
    ("hard_cuts", r"\b(?:use |with |go back to )?(?:hard|straight|plain) cuts\b|\bno (?:transitions|crossfades|dissolves)\b"),
    ("pro", r"\bmake (?:it|this|the video) (?:look |feel )?(?:more )?professional(?:ly edited)?\b"
            r"|\b(?:look|looks) professionally edited\b"),
    ("keep_original", r"\b(?:preserve|keep|maintain|retain) (?:the |my )?original (?:resolution|size|quality|aspect(?: ratio)?|format|dimensions|framing)\b"
                      r"|\b(?:in|at) (?:the )?(?:original|full) (?:resolution|size|quality)\b"),
    ("captions_color", r"\b(?:make|change|turn|set|switch) (?:the )?(?:captions?|subtitles?|subs|them|caption text|text) "
                       r"(?:to |into )?(" + COLORS + r")\b"),
    # "add yellow captions", "captions with a yellow highlight", "yellow-highlighted subtitles".
    ("captions", r"\b(?:" + _CAP_ADD + r")\s+(?:(?:some|the|a|nice|new)\s+)?(?:(?:" + _CAP_MOD + r")\s+)*" + _CAPN
                 + _CAP_TAIL + r"?\b"
                 r"|\b(?:(?:" + _CAP_MOD + r")\s+)*(?:" + COLORS + r")\s+(?:(?:" + _CAP_MOD + r")\s+)*" + _CAPN + _CAP_TAIL + r"?\b"
                 r"|\b" + _CAPN + _CAP_TAIL + r"\b"
                 r"|\bcaption (?:it|this|the video)\b"),
    ("captions_hl", r"\b(?:with |in |and )?(?:a |the )?(" + COLORS + r") (?:word )?highlight(?:s|ed|ing)?\b"
                    r"|\bhighlight(?:ed|ing)? (?:the )?(?:words? |current word |spoken word )?in (" + COLORS + r")\b"),
    ("captions_quiet", r"\b(?:make )?(?:the )?(?:captions?|subtitles?) (?:less distracting|smaller|subtler|quieter)\b"),
    ("punch_in", r"\b(?:zoom|punch) in on (?:the )?(?:important|key|main|best) (?:parts|points|moments|bits)\b"
                 r"|\bmake it more dynamic\b|\badd (?:some )?(?:punch[- ]ins|zooms)\b"),
    ("reframe", r"\b(?:make (?:it |this |the video )?|turn (?:it |this )?(?:into )?|as (?:a )?|in )"
                r"(vertical|portrait|square|landscape|horizontal|widescreen)\b"),
    ("platforms", r"\b(?:for|to|as|on)\s+((?:tiktok|reels?|instagram|youtube shorts|shorts|youtube|all platforms|everywhere)"
                  r"(?:(?:,\s*|\s+and\s+|\s*,\s*and\s+)(?:tiktok|reels?|instagram|youtube shorts|shorts|youtube))*)\b"),
    ("export", r"\b(?:export|render|save)(?:\s+(?:it|this|that|the (?:finished |final |edited )?(?:video|clip|result|edit|cut|version)|again|everything|out))*\b"),
    ("undo", r"\bundo (?:that|it|the last (?:change|edit))\b"),
]
SPOT_RE = [(name, re.compile(pat)) for name, pat in SPOTS]

PACE_STYLES = {"natural": "natural", "normal": "natural", "relaxed": "relaxed", "slow": "relaxed", "slower": "relaxed",
               "fast": "fast", "faster": "fast", "snappy": "fast", "snappier": "fast", "tight": "fast",
               "energetic": "fast", "punchy": "fast", "punchier": "fast"}

ASPECTS = {"vertical": "9:16", "portrait": "9:16", "square": "1:1", "landscape": "16:9", "horizontal": "16:9",
           "widescreen": "16:9"}


def _platform_list(text: str) -> list[str]:
    if re.search(r"all platforms|everywhere", text):
        return ["tiktok", "reels", "shorts"]
    out = []
    for part in re.split(r",|\band\b", text.replace("youtube shorts", "shorts")):
        key = part.strip()
        name = PLATFORM.get(key)
        if name and name not in out:
            out.append(name)
    return out


def _compound(text: str) -> Plan:
    plan = Plan(text=text, compound=True)
    used = [False] * len(text)
    found: dict[str, list[re.Match]] = {}
    for name, rx in SPOT_RE:
        for m in rx.finditer(text):
            a, b = m.span()
            if b <= a or any(used[a:b]):
                continue
            for i in range(a, b):
                used[i] = True
            found.setdefault(name, []).append(m)

    # Leftover words that aren't glue mean part of the request wasn't understood.
    leftover = "".join(" " if used[i] else c for i, c in enumerate(text))
    for chunk in re.split(r"\s*,\s*", leftover):
        words = re.findall(r"[a-z0-9':]+", chunk)
        meant = [i for i, w in enumerate(words) if w not in GLUE]
        if any(words[i] not in VERBS for i in meant):  # quoted as said, minus glue at either end
            plan.unknown.append(" ".join(words[meant[0]:meant[-1] + 1]))

    # Cleanup: what exactly to remove.
    pauses = fillers = False
    if "cleanup" in found:
        pauses = fillers = True
    for m in found.get("remove_obj", []):
        obj = m.group(1)
        if re.search(r"pause|silen|gap|dead|air|space|break", obj):
            pauses = True
        if re.search(r"filler|filter|\bums?\b|\buhs?\b|umms?|uhms?|\bahs?\b|hesitation|stumble|stutter", obj):
            fillers = True

    pace = None
    for m in found.get("pace", []):
        word = next(g for g in m.groups() if g)
        pace = PACE_STYLES.get(word, "natural")
    if "pro" in found and pace is None:
        pace = "natural"

    steps: list[Step] = []
    if "open_latest" in found:
        steps.append(open_step(found["open_latest"][0].group(0)))
    for m in found.get("remove_part", []):
        steps.append(Step("remove_part", {"query": m.group(1).strip()}, f"Remove “{clip_words(m.group(1))}”"))
    for m in found.get("hook", []):
        steps.append(Step("make_hook", {"query": m.group(1).strip()}, f"Open with “{clip_words(m.group(1))}”"))
    if pauses or fillers or pace:
        if not (pauses or fillers):
            pauses = fillers = True  # "make it snappier" on its own means a full cleanup at that pace
        label = "Remove pauses and filler words" if pauses and fillers else (
            "Remove pauses" if pauses else "Remove filler words")
        args = {"include_silence": pauses, "include_fillers": fillers}
        if pace:
            args["pace"] = pace
            label += f" ({pace} pacing)"
        steps.append(Step("remove_fillers", args, label))
    if "relax" in found:
        steps.append(Step("remove_fillers", {"adjust": "relax"}, "Keep more natural pauses"))
    if "tighten" in found:
        steps.append(Step("remove_fillers", {"adjust": "tighten"}, "Tighter pacing"))
    if "smooth" in found or "pro" in found:
        steps.append(Step("set_transitions", {"style": "smooth"}, "Smooth the cuts"))
    elif "hard_cuts" in found:
        steps.append(Step("set_transitions", {"style": "cut"}, "Hard cuts"))
    if "punch_in" in found:
        steps.append(Step("punch_in", {}, "Punch in on key points"))
    for m in found.get("reframe", [])[:1]:
        steps.append(Step("reframe", {"aspect": ASPECTS[m.group(1)]}, f"Make it {m.group(1)}"))
    if "captions_off" in found:
        steps.append(Step("set_caption_style", {"auto": False}, "Captions off"))
    elif "captions" in found or "captions_color" in found or "captions_quiet" in found or "captions_hl" in found:
        args: dict = {"auto": True}
        for m in found.get("captions", []):
            args.update(caption_colours(m.group(0)))
        for m in found.get("captions_color", []):
            args["color"] = m.group(1)
        for m in found.get("captions_hl", []):
            args["highlight"] = m.group(1) or m.group(2)
        if "captions_quiet" in found:
            args["preset"] = "minimal"
        label = "Add captions" if "captions" in found else "Restyle captions"
        if args.get("color"):
            label += f" ({args['color']})"
        if args.get("highlight"):
            label += f" ({args['highlight']} highlight)"
        steps.append(Step("set_caption_style", args, label))
    platforms: list[str] = []
    for m in found.get("platforms", []):
        platforms += [p for p in _platform_list(m.group(1)) if p not in platforms]
    if "keep_original" in found and (platforms or found.get("reframe")):
        plan.unknown.append("keep the original resolution, but also reframe for a platform (say which you want)")
    if "export" in found:
        args = {"platforms": platforms} if platforms else {"platform": "original"}
        label = "Export" + (" for " + ", ".join(p.title() for p in platforms) if platforms else
                            " at original resolution" if "keep_original" in found else "")
        steps.append(Step("export", args, label))
    elif platforms:
        plan.unknown.append("for " + ", ".join(platforms) + " (say “export for …”)")
    if "undo" in found:
        steps.append(Step("undo", {}, "Undo"))
    plan.steps = steps
    return plan


FOLDERS = {"download": "Downloads", "desktop": "Desktop", "document": "Documents", "videos": "Videos",
           "movies": "Movies", "pictures": "Pictures", "photos": "Pictures", "camera roll": "Pictures",
           "onedrive": "OneDrive"}


def video_source(phrase: str) -> str | None:
    """Which video "latest" means. None is the default: your newest recording (Downloads excluded).
    "downloads" and other folder names look only in that folder; "imports" are clips Cut! already has."""
    folder = (re.search(r"\b(?:from|in|out of|inside|on|off) (?:my |the )?(" + _FOLDER + r")\b", phrase)
              or re.search(r"\b(desktop|documents|camera roll|onedrive)\b", phrase))
    if folder:
        return next(v for k, v in FOLDERS.items() if folder.group(1).startswith(k))
    if re.search(r"\bdownload", phrase):
        return "Downloads"
    if re.search(r"\b(?:imported|uploaded|added)\b|\b(?:latest|newest|last|recent) (?:import|upload)s?\b", phrase):
        return "imports"
    return None


def open_step(phrase: str) -> Step:
    source = video_source(phrase)
    if source is None:
        return Step("open_video", {"query": "latest"}, "Open latest recording")
    label = "Open latest imported clip" if source == "imports" else f"Open latest video from {source}"
    return Step("open_video", {"query": "latest", "source": source}, label)


def caption_colours(phrase: str) -> dict:
    """Colours named with captions. A colour said as text ("yellow text") colours the words; any other
    ("yellow captions", "captions in yellow", "a yellow highlight") is the spoken-word highlight, the
    look creators mean by yellow captions: white words with the current word in yellow."""
    out: dict = {}
    for m in re.finditer(r"\b(" + COLORS + r")\b(\s+(?:text|font|words?)\b(?!\s+(?:highlight|by)))?", phrase):
        out["color" if m.group(2) else "highlight"] = m.group(1)
    return out


def clip_words(text: str, n: int = 6) -> str:
    words = text.strip().split()
    return " ".join(words[:n]) + ("…" if len(words) > n else "")


# "Open Cut, …" / "In Cut, …" / "Use Cut to …": the app's name, said before the request.
APP_RE = re.compile(r"^(?:(?:please|can you|could you|go|now|ok|okay|hey|alright|so|and|um|uh)[,\s]+)*(?:(?:open|launch|start|fire|bring|pull|load)(?:\s+up)?"
                    r"|switch to|go to|use|using|in|with|on)\s+(?:the\s+)?(?:cut|cuts|kut)(?:\s+(?:app|studio|editor|"
                    r"video editor))?(?=,|\s|$)(?:\s*,\s*|\s+and(?:\s+then)?\s+|\s+then\s+|\s+to\s+|\s+(?:and\s+)?)?")


def parse(text: str) -> Plan:
    t = normalize(text)
    if not t:
        return Plan(text=t)
    m = APP_RE.match(t)
    if m and m.group(0).strip():
        rest = t[m.end():].strip(" ,")
        if not rest:
            return Plan(text=t, steps=[Step("open_studio", {}, "Open Cut!")])
        plan = _parse(rest)
        plan.text = t
        return plan
    return _parse(t)


def _parse(t: str) -> Plan:
    single = _single(t)
    plan = _compound(t)
    # A request that names several actions is never one command: "open my latest recording,
    # remove the pauses…" must not be read as "open" with the rest as a file name. Nor is
    # "open my latest video from Downloads" a file called "latest video from downloads".
    opens_latest = plan.ok and [s.name for s in plan.steps] == ["open_video"] and single and single.name == "open_video"
    if single is not None and not (plan.ok and len(plan.steps) >= 2) and not opens_latest:
        return Plan(text=t, steps=[single])
    if not plan.steps and not plan.unknown:
        plan.unknown.append(t)
    return plan


# What to show people: only phrasings covered by tests/test_intent.py.
EXAMPLES = [
    "Clean up my latest recording, remove the pauses and filler words, add captions and export it",
    "Remove the long pauses",
    "Remove my ums and uhs",
    "Remove the part where I introduce myself",
    "Start with the part where I explain the trick",
    "Make the cuts less aggressive and keep the natural pauses",
    "Change the captions to yellow and export again",
    "Make it vertical",
    "Undo that last change",
]
