"""The plain-words parser: every phrasing shown to users is covered here."""

import pytest

from cut import intent


def names(text):
    plan = intent.parse(text)
    return [(s.name, s.args) for s in plan.steps], plan.unknown


def test_demo_command_is_one_plan_in_order():
    steps, unknown = names("Clean up my latest recording, remove the pauses and filler words, add captions and export it.")
    assert unknown == []
    assert steps == [
        ("open_video", {"query": "latest"}),
        ("remove_fillers", {"include_silence": True, "include_fillers": True}),
        ("set_caption_style", {"auto": True}),
        ("export", {"platform": "original"}),  # keeps the frame: no silent crop to vertical
    ]


@pytest.mark.parametrize("text", [
    "Clean up my latest recording. Remove the pauses and filler words, add captions, and export it.",
    "clean up my latest recording remove the pauses and filler words add captions and export it",
    "Hey Cut, clean up my latest recording, remove the pauses and filler words, add captions and export it",
    "Please clean up my latest recording, then remove the pauses and filler words, add captions and then export it",
])
def test_demo_command_survives_asr_punctuation_and_politeness(text):
    steps, unknown = names(text)
    assert unknown == []
    assert [s for s, _ in steps] == ["open_video", "remove_fillers", "set_caption_style", "export"]


def test_every_advertised_example_parses_completely():
    for text in intent.EXAMPLES:
        plan = intent.parse(text)
        assert plan.ok, (text, plan.unknown)


@pytest.mark.parametrize("text,expected", [
    ("Remove the long pauses", ("remove_fillers", {"include_silence": True, "include_fillers": False})),
    ("Remove my ums and uhs", ("remove_fillers", {"include_silence": False, "include_fillers": True})),
    ("get rid of the awkward pauses", ("remove_fillers", {"include_silence": True, "include_fillers": False})),
    ("Remove the part where I introduce myself", ("remove_part", {"query": "introduce myself"})),
    ("Start with the part where I explain the trick", ("make_hook", {"query": "the trick"})),
    ("Open with the part about the price", ("make_hook", {"query": "the price"})),
    ("Make the cuts less aggressive and keep the natural pauses", ("remove_fillers", {"adjust": "relax"})),
    ("Make it vertical", ("reframe", {"aspect": "9:16"})),
    ("Undo that last change", ("undo", {})),
    ("Remove the captions", ("set_caption_style", {"auto": False})),
    ("Make the captions less distracting", ("set_caption_style", {"auto": True, "preset": "minimal"})),
    ("cut at twenty two seconds", ("cut_here", {"at": "22 seconds"})),
    ("Go to 1:15", ("seek", {"time": "1:15"})),
])
def test_single_requests(text, expected):
    steps, unknown = names(text)
    assert unknown == [] and steps == [expected]


def test_captions_colour_then_export_again():
    steps, unknown = names("Change the captions to yellow and export again")
    assert unknown == []
    assert steps == [("set_caption_style", {"auto": True, "color": "yellow"}), ("export", {"platform": "original"})]


def test_platforms_are_collected_for_export():
    steps, unknown = names("clean this up and export it for TikTok, Reels and Shorts")
    assert unknown == []
    assert steps[-1] == ("export", {"platforms": ["tiktok", "reels", "shorts"]})


@pytest.mark.parametrize("text,leftover", [
    ("Clean up my latest recording and add music", "add music"),
    ("export it for myspace", "myspace"),
    ("remove the pauses and make it sparkle", "sparkle"),
])
def test_anything_not_understood_blocks_the_whole_request(text, leftover):
    plan = intent.parse(text)
    assert not plan.ok
    assert any(leftover in u for u in plan.unknown)


def test_like_and_so_are_not_treated_as_fillers_to_remove():
    from cut.timeline import is_filler
    assert all(is_filler(w) for w in ["um", "Ummm,", "uhh", "Hmm.", "erm", "uh-"])
    assert not any(is_filler(w) for w in ["like", "so", "you", "know", "umbrella", "her", "huh"])


def test_wake_word_only_with_punctuation():
    assert names("Cut! clean this up")[0][0][0] == "remove_fillers"
    assert names("cut at 22 seconds")[0] == [("cut_here", {"at": "22 seconds"})]
    assert names("cut")[0] == [("cut_here", {})]


def test_landing_page_shows_only_tested_examples():
    from pathlib import Path
    web = (Path(__file__).resolve().parents[2] / "web" / "lib" / "examples.ts").read_text()
    shown = [line.strip().strip(",").strip('"') for line in web.splitlines() if line.strip().startswith('"')]
    assert shown == intent.EXAMPLES


ULTIMATE = ("Open my latest recording, remove the pauses and filler words, make the pacing natural, smooth out the "
            "cuts, add captions with yellow highlights, preserve the original resolution and export the finished video.")


def test_the_whole_demo_sentence_is_one_plan():
    steps, unknown = names(ULTIMATE)
    assert unknown == []
    assert steps == [
        ("open_video", {"query": "latest"}),
        ("remove_fillers", {"include_silence": True, "include_fillers": True, "pace": "natural"}),
        ("set_transitions", {"style": "smooth"}),
        ("set_caption_style", {"auto": True, "highlight": "yellow"}),
        ("export", {"platform": "original"}),
    ]


def test_a_request_naming_several_actions_is_never_read_as_open_with_a_file_name():
    steps, unknown = names("open my latest recording and make it vertical")
    assert unknown == [] and steps == [("open_video", {"query": "latest"}), ("reframe", {"aspect": "9:16"})]
    assert names("open beach trip")[0] == [("open_video", {"query": "beach trip"})]


@pytest.mark.parametrize("text,expected", [
    ("Make the cuts smoother", [("set_transitions", {"style": "smooth"})]),
    ("Smooth out the jump cuts", [("set_transitions", {"style": "smooth"})]),
    ("Use hard cuts", [("set_transitions", {"style": "cut"})]),
    ("Make the pacing more natural", [("remove_fillers", {"adjust": "relax"})]),
    ("Don't cut it so aggressively", [("remove_fillers", {"adjust": "relax"})]),
    ("Keep my natural pauses", [("remove_fillers", {"adjust": "relax"})]),
    ("Make the video more energetic",
     [("remove_fillers", {"include_silence": True, "include_fillers": True, "pace": "fast"})]),
    ("Use relaxed pacing",
     [("remove_fillers", {"include_silence": True, "include_fillers": True, "pace": "relaxed"})]),
    ("Make it look professionally edited",
     [("remove_fillers", {"include_silence": True, "include_fillers": True, "pace": "natural"}),
      ("set_transitions", {"style": "smooth"})]),
])
def test_editing_style_phrasings_are_deterministic(text, expected):
    for _ in range(2):  # same words, same plan, every time
        steps, unknown = names(text)
        assert unknown == [] and steps == expected


def test_original_resolution_conflicts_with_a_platform_crop():
    plan = intent.parse("keep the original resolution and export it for TikTok")
    assert not plan.ok and plan.unknown


# --------------------------------------------------------------------------- the final demonstration request

DEMO = ("Open Cut, import my latest video from Downloads, remove pauses and filler words, smooth the cuts "
        "and add yellow captions.")
DEMO_PLAN = [
    ("open_video", {"query": "latest", "source": "Downloads"}),
    ("remove_fillers", {"include_silence": True, "include_fillers": True}),
    ("set_transitions", {"style": "smooth"}),
    ("set_caption_style", {"auto": True, "highlight": "yellow"}),
]


def test_the_demo_request_is_one_edit_only_plan():
    steps, unknown = names(DEMO)
    assert unknown == [] and steps == DEMO_PLAN  # no export: an edit is complete without one


# The same request as people actually say it, and as speech recognition writes it down.
@pytest.mark.parametrize("text", [
"Open Cut, import my latest video from Downloads, remove pauses and filler words, smooth the cuts and add yellow captions.",
"open cut import my latest video from downloads remove pauses and filler words smooth the cuts and add yellow captions",
"Open Cut. Import my latest video from Downloads. Remove pauses and filler words. Smooth the cuts, and add yellow captions.",
"Open up Cut and import the newest video in my Downloads folder, then remove the pauses and the filler words, smooth out the cuts, and add captions in yellow.",
"Launch Cut, grab the most recent video from my downloads, cut out the pauses and ums, smooth the jump cuts and give it yellow captions.",
"Open Cut, import my latest downloaded video, get rid of the silences and filler words, make the cuts smoother and add yellow highlighted captions.",
"Hey Cut, take the video I just downloaded, remove the long pauses and filler words; smooth the cuts; add yellow captions please.",
"Open the Cut app and import my latest video from Downloads, remove pauses and filler words, smooth the cuts, add yellow captions",
"Open Cut, import my latest video from down loads, remove pauses and filler words, smooth the cuts and add yellow captions",
"Open Cut, import my latest video from Downloads, remove pauses and filter words, smooth the cuts and add yellow captions",
"Open Cut, import my latest video from Downloads, remove the pauses and um filler words, smooth the cuts and add yellow captions",
"In Cut, open my latest download, remove pauses and filler words, smooth the cuts and add captions with a yellow highlight.",
"Use Cut to import my newest video from Downloads and remove the pauses and fillers, smooth the transitions and add yellow subtitles.",
"Open Cut — import my latest video from Downloads — remove pauses and filler words — smooth the cuts and add yellow captions.",
"Open Cut, import my last video from Downloads, remove pauses and filler words, smooth the cuts and put on yellow captions",
"Open Cut and import my latest video from the Downloads folder. Then remove the pauses and filler words, smooth the cuts, and finally add yellow captions.",
"Open Cut, import my latest video from Downloads, remove pauses, filler words, smooth the cuts and add yellow captions",
"Open Cut! Import my latest video from Downloads, remove all the pauses and filler words, smooth the cuts and add yellow captions.",
"Okay, open Cut, import my latest video from Downloads, remove the pauses and filler words, smooth out the cuts and add some yellow captions.",
"Open Cut, import the latest video from Downloads, remove the ums, uhs and pauses, smooth the cuts and add yellow captions.",
"Can you open Cut, import my latest video from Downloads, remove pauses and filler words, smooth the cuts and add yellow captions?",
"Open Cut, import my latest video from Downloads, remove pauses & filler words, smooth the cuts & add yellow captions.",
"Open Cut, import my latest video from Downloads, remove pauses and filler words, smooth the cuts, and add captions highlighted in yellow.",
"Open Cut, import my latest video from my Downloads, remove pauses and filler words, smooth the cuts and add yellow word-by-word captions.",
])
def test_the_demo_request_in_other_words(text):
    steps, unknown = names(text)
    assert unknown == [], unknown
    assert steps == DEMO_PLAN


@pytest.mark.parametrize("text,leftover", [
    ("Open Cut, import my latest video from Downloads, remove pauses and filler words, add background music",
     "add background music"),
    ("Open Cut, import my latest video from Downloads and add a sparkle effect", "add a sparkle effect"),
    ("Open Cut, import my latest video from Downloads, remove pauses, and send it to my mom", "send it to my mom"),
    ("Open Cut, import my latest video from Downloads, remove pauses and filler words, smooth the cuts and add "
     "yellow captions and a logo", "logo"),
    ("add music", "add music"),
])
def test_an_unsupported_part_still_blocks_the_whole_request(text, leftover):
    plan = intent.parse(text)
    assert not plan.ok and leftover in plan.unknown


@pytest.mark.parametrize("text,source", [
    ("import my latest video from Downloads", "Downloads"),
    ("open the video I just downloaded", "Downloads"),
    ("use my latest downloaded clip", "Downloads"),
    ("open my latest download", "Downloads"),
    ("open my newest video from my desktop", "Desktop"),
    ("grab the latest clip from my Videos folder", "Videos"),
    ("open the latest clip I imported", "imports"),
    ("open my latest recording", None),
    ("import my latest video", None),
    ("open the video I just recorded", None),
])
def test_which_latest_video(text, source):
    steps, unknown = names(text)
    assert unknown == [] and steps[0][0] == "open_video"
    assert steps[0][1].get("source") == source


def test_the_current_video_needs_no_opening():
    steps, unknown = names("Edit the current video: remove the pauses and add captions")
    assert unknown == [] and [s for s, _ in steps] == ["remove_fillers", "set_caption_style"]


@pytest.mark.parametrize("text", ["Open Cut", "open cut.", "Launch Cut", "Open up the Cut app", "Okay, open Cut!"])
def test_open_cut_on_its_own_opens_the_studio(text):
    assert names(text) == ([("open_studio", {})], [])


def test_open_cut_never_swallows_a_real_cut():
    assert names("cut at 22 seconds")[0] == [("cut_here", {"at": "22 seconds"})]
    assert names("open cutting room footage")[0] == [("open_video", {"query": "cutting room footage"})]


@pytest.mark.parametrize("text,expected", [
    ("add yellow captions", {"auto": True, "highlight": "yellow"}),
    ("add captions in yellow", {"auto": True, "highlight": "yellow"}),
    ("add captions with a yellow highlight", {"auto": True, "highlight": "yellow"}),
    ("add yellow highlighted captions", {"auto": True, "highlight": "yellow"}),
    ("put on captions highlighted in red", {"auto": True, "highlight": "red"}),
    ("add captions with yellow text", {"auto": True, "color": "yellow"}),
    ("change the captions to yellow", {"auto": True, "color": "yellow"}),
    ("add captions", {"auto": True}),
])
def test_caption_colours(text, expected):
    steps, unknown = names(text)
    assert unknown == [] and steps == [("set_caption_style", expected)]
