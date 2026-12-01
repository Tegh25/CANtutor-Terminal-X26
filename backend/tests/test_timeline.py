from cut.timeline import (compute_plan, map_src_range, merge_ranges, out_to_src, sentence_at, sentences,
                          snap_time, src_to_out, subtract_ranges)

WORDS = [
    {"text": "So", "start": 0.5, "end": 0.7},
    {"text": "um", "start": 0.8, "end": 1.0},
    {"text": "the", "start": 1.1, "end": 1.2},
    {"text": "price", "start": 1.25, "end": 1.6},
    {"text": "is", "start": 1.65, "end": 1.75},
    {"text": "insane.", "start": 1.8, "end": 2.3},
    {"text": "Watch", "start": 3.5, "end": 3.8},
    {"text": "this.", "start": 3.85, "end": 4.2},
]


def el(edits=None, duration=10.0, **kw):
    return {"duration": duration, "aspect": "source", "edits": edits or [], "markers": [],
            "captionStyle": {"auto": False, "punchlines": []}, **kw}


def test_ranges():
    assert merge_ranges([[1, 2], [1.5, 3], [5, 6]]) == [[1, 3], [5, 6]]
    assert subtract_ranges([[0, 10]], [[2, 3], [5, 6]]) == [[0, 2], [3, 5], [6, 10]]


def test_cut_shortens_output_and_maps_times():
    plan = compute_plan(el([{"id": "a", "type": "cut", "start": 2, "end": 4}]))
    assert plan["out_duration"] == 8.0
    assert src_to_out(plan, 5.0) == 3.0
    assert src_to_out(plan, 3.0) is None  # removed
    assert out_to_src(plan, 3.0) == 5.0


def test_slowmo_doubles_length_and_roundtrips():
    plan = compute_plan(el([{"id": "s", "type": "slowmo", "start": 2, "end": 3, "rate": 0.5}]))
    assert plan["out_duration"] == 11.0
    o = src_to_out(plan, 2.5)
    assert o == 3.0
    assert out_to_src(plan, o) == 2.5


def test_move_puts_hook_first():
    plan = compute_plan(el([{"id": "m", "type": "move", "start": 6, "end": 8, "to": 0}]))
    assert plan["pieces"][0]["src_start"] == 6 and plan["pieces"][0]["out_start"] == 0
    assert plan["out_duration"] == 10.0
    assert src_to_out(plan, 0.0) == 2.0


def test_zoom_and_split_subdivide_pieces():
    plan = compute_plan(el([
        {"id": "z", "type": "zoom", "at": 4, "duration": 1, "scale": 1.3},
        {"id": "p", "type": "split", "at": 7},
    ]))
    zoomed = [p for p in plan["pieces"] if p["zoom"] > 1]
    assert len(zoomed) == 1 and zoomed[0]["src_start"] == 4 and zoomed[0]["src_end"] == 5
    assert {p["clip"] for p in plan["pieces"]} == {0, 1}


def test_snap_prefers_gaps_between_words():
    t, kind = snap_time(2.9, WORDS, [], 0.6)
    assert kind == "gap" and abs(t - 2.9) < 0.01  # midpoint of 2.3..3.5
    t, kind = snap_time(1.22, WORDS, [], 0.6)
    assert 1.2 <= t <= 1.25
    t, kind = snap_time(8.0, WORDS, [], 0.6)
    assert kind == "raw" and t == 8.0


def test_sentences_split_on_punctuation():
    s = sentences(WORDS)
    assert [x["text"] for x in s] == ["So um the price is insane.", "Watch this."]


def test_auto_captions_follow_cuts_and_punchlines():
    edits = [{"id": "c", "type": "cut", "start": 0.75, "end": 1.05, "reason": "filler"}]
    plan = compute_plan(el(edits, captionStyle={"auto": True, "punchlines": [5], "color": "#FFFFFF",
                                                "highlight": "#FFD400"}), WORDS)
    texts = {p["text"] for ev in plan["captions"] for p in ev["parts"]}
    assert "um" not in texts and "price" in texts
    highlighted = {p["text"] for ev in plan["captions"] for p in ev["parts"] if p["hl"]}
    assert highlighted == {"insane"}


def test_manual_caption_spans_map_to_output():
    plan = compute_plan(el([
        {"id": "x", "type": "cut", "start": 1, "end": 2},
        {"id": "cap", "type": "caption", "start": 0.5, "end": 2.5, "text": "bro what"},
    ]))
    assert map_src_range(plan, 0.5, 2.5) == [[0.5, 1.5]]
    assert plan["captions"][0]["parts"][0]["text"] == "bro what"


def test_boundary_between_pieces_maps_to_the_later_one():
    plan = compute_plan(el([{"id": "a", "type": "cut", "start": 2, "end": 4}]))
    assert out_to_src(plan, 2.0) == 4.0  # not 2.0, the end of the piece before the cut
    assert out_to_src(plan, 1.9) == 1.9
    assert out_to_src(plan, plan["out_duration"]) == 10.0


def test_sentence_at_prefers_the_sentence_that_starts_there():
    words = [{"text": "One.", "start": 0.0, "end": 1.0}, {"text": "Two.", "start": 1.1, "end": 2.0}]
    assert sentence_at(words, 1.1)["text"] == "Two."
    assert sentence_at(words, 0.9)["text"] == "One."
    assert sentence_at(words, 1.02)["text"] == "One."
    assert sentence_at(words, 5.0) is None


def test_refine_words_fixes_whisper_tail_glitch():
    from cut.timeline import refine_words
    words = [{"text": "edit", "start": 3.66, "end": 3.82}, {"text": "a", "start": 3.82, "end": 4.54},
             {"text": "video.", "start": 4.54, "end": 4.56}, {"text": "Ah,", "start": 6.28, "end": 6.56}]
    out = refine_words(words, [[4.386, 6.245]])
    a, video = out[1], out[2]
    assert a["end"] - a["start"] < 0.2          # "a" no longer stretched
    assert video["end"] - video["start"] > 0.2  # "video" has a real span
    assert video["end"] <= 4.39                 # and stops where the silence starts


def test_words_inside_a_silence_are_dropped_as_invented():
    from cut.timeline import refine_words
    words = [{"text": "forever.", "start": 11.7, "end": 12.06}, {"text": "Ever.", "start": 13.26, "end": 13.82},
             {"text": "And", "start": 14.7, "end": 14.92}]
    out = refine_words(words, [[12.1, 14.6]])
    assert [w["text"] for w in out] == ["forever.", "And"]


def test_a_mostly_cut_word_leaves_no_caption_sliver():
    # The cut ends 30 ms before the hesitation does (it snapped to the audio, the word to Whisper).
    edits = [{"id": "c", "type": "cut", "start": 0.78, "end": 0.97, "reason": "filler"}]
    plan = compute_plan(el(edits, captionStyle={"auto": True, "punchlines": [], "color": "#FFFFFF",
                                                "highlight": "#FFD400"}), WORDS)
    texts = [p["text"] for ev in plan["captions"] for p in ev["parts"]]
    assert "um" not in texts and "So" in texts and "the" in texts


def test_smooth_cuts_alternate_the_framing_at_each_jump():
    edits = [{"id": "a", "type": "cut", "start": 2, "end": 3}, {"id": "b", "type": "cut", "start": 5, "end": 6},
             {"id": "z", "type": "zoom", "at": 7, "duration": 1, "scale": 1.3}]
    hard = compute_plan(el(edits))
    smooth = compute_plan(el(edits, transitions="smooth"))
    assert [p["zoom"] for p in hard["pieces"]] == [1.0, 1.0, 1.0, 1.3, 1.0]
    # full, tighter after the first cut, full after the second; the user's own zoom stays
    assert [p["zoom"] for p in smooth["pieces"]] == [1.0, 1.08, 1.0, 1.3, 1.0]
    assert smooth["out_duration"] == hard["out_duration"]
