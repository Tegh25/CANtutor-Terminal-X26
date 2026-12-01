import subprocess

from cut import config, transcribe


def test_falls_through_providers_and_estimates_from_text(monkeypatch, tmp_path):
    audio = tmp_path / "a.mp3"
    # 1 s tone, 0.8 s silence, 1 s tone.
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=2.8",
                    "-af", "volume='if(between(t,1,1.8),0,1)':eval=frame", str(audio)], check=True)
    monkeypatch.setattr(config, "TRANSCRIBER", "auto")
    monkeypatch.setattr(transcribe, "available_providers", lambda: ["backboard", "openai"])

    def no_timings(_):
        raise transcribe.NoTimings("text only", "So um the price is insane")

    def broken(_):
        raise RuntimeError("401")

    monkeypatch.setattr(transcribe, "_backboard", no_timings)
    monkeypatch.setattr(transcribe, "_openai", broken)
    words, provider = transcribe.transcribe(audio)
    assert provider == "backboard~"
    assert [w["text"] for w in words] == ["So", "um", "the", "price", "is", "insane"]
    assert all(b["start"] >= a["start"] for a, b in zip(words, words[1:]))
    assert words[-1]["end"] <= 2.85
    # No word sits inside the silent gap.
    assert not any(1.05 < (w["start"] + w["end"]) / 2 < 1.75 for w in words)


def test_first_provider_with_words_wins(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "TRANSCRIBER", "auto")
    monkeypatch.setattr(transcribe, "available_providers", lambda: ["backboard", "local"])
    monkeypatch.setattr(transcribe, "_backboard", lambda _: (_ for _ in ()).throw(transcribe.NoTimings("x", "hi")))
    monkeypatch.setattr(transcribe, "_local", lambda _: [{"text": "hi", "start": 0.1, "end": 0.4}])
    words, provider = transcribe.transcribe(tmp_path / "unused.mp3")
    assert provider == "local" and words[0]["text"] == "hi"


def test_finds_backboard_word_list():
    body = {"voice_records": {"stt": {"transcript": "So um", "provider_output": {"openai": {
        "words": [{"word": "So", "start": 0.0, "end": 0.4}, {"word": "um", "start": 0.5, "end": 0.7}]}}}}}
    assert [w["text"] for w in transcribe._clean(transcribe._find_words(body))] == ["So", "um"]
    assert transcribe._find_transcript(body) == "So um"


def test_punctuation_is_copied_from_transcript():
    words = [{"text": t, "start": i, "end": i + 0.5} for i, t in enumerate(["So", "um", "the", "price", "Wow"])]
    out = transcribe.punctuate(words, "So, um, the price. Wow!")
    assert [w["text"] for w in out] == ["So,", "um,", "the", "price.", "Wow!"]


def test_hyphenated_words_are_joined_back():
    from cut.transcribe import _clean
    words = [{"word": " read", "start": 1.0, "end": 1.2}, {"word": "-after", "start": 1.2, "end": 1.4},
             {"word": "-write", "start": 1.4, "end": 1.7}, {"word": " data", "start": 1.8, "end": 2.0}]
    assert [w["text"] for w in _clean(words)] == ["read-after-write", "data"]
    assert _clean(words)[0]["end"] == 1.7
