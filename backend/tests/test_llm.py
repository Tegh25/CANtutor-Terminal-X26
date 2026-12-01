"""Language requests: Backboard.io when a key is set, the local matcher otherwise or if it fails."""

from cut import config, llm


def test_a_backboard_key_turns_backboard_on_and_no_key_stays_local():
    assert config.llm_choice("auto", "bb-key", "") == "backboard"
    assert config.llm_choice("", "bb-key", "sk-key") == "backboard"  # Backboard first
    assert config.llm_choice("auto", "", "sk-key") == "openai"
    assert config.llm_choice("auto", "", "") == "local"  # no key: nothing leaves this computer
    assert config.llm_choice("local", "bb-key", "") == "local"  # a named choice wins


class _Reply:
    status_code = 200

    def raise_for_status(self):
        pass

    def json(self):
        return {"content": '{"sentence": 2}'}


SENTS = [{"index": i, "start": float(i), "text": t} for i, t in enumerate(["Hi.", "I edit videos.", "It's free."])]


def test_backboard_is_asked_with_the_key_and_its_answer_is_used(monkeypatch):
    seen = {}

    def post(url, headers, json, timeout):
        seen.update(url=url, key=headers.get("X-API-Key"), model=json.get("model_name"), memory=json.get("memory"))
        return _Reply()
    monkeypatch.setattr(config, "LLM", "backboard")
    monkeypatch.setattr(config, "BACKBOARD_API_KEY", "bb-test")
    monkeypatch.setattr(llm.httpx, "post", post)
    assert llm.find_sentence("the part about the price", SENTS) == (2, "llm")
    assert seen == {"url": f"{config.BACKBOARD_URL}/threads/messages", "key": "bb-test",
                    "model": config.BACKBOARD_MODEL, "memory": "off"}


def test_if_backboard_is_unreachable_the_local_matcher_answers(monkeypatch):
    def down(*a, **k):
        raise llm.httpx.ConnectError("offline")
    monkeypatch.setattr(config, "LLM", "backboard")
    monkeypatch.setattr(config, "BACKBOARD_API_KEY", "bb-test")
    monkeypatch.setattr(llm.httpx, "post", down)
    assert llm.find_sentence("it's free", SENTS) == (2, "keyword")


def test_without_a_key_nothing_is_sent(monkeypatch):
    monkeypatch.setattr(config, "LLM", "local")
    monkeypatch.setattr(llm.httpx, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("sent")))
    assert llm.find_sentence("it's free", SENTS) == (2, "keyword")
