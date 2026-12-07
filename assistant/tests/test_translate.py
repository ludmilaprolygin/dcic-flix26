import pytest

from assistant.llm import LLMUnavailable
from assistant.translate import (
    TranslateRequest,
    Translator,
    UnsupportedLanguage,
    cache_key,
    clean_output,
    mask_names,
    names_in,
    unmask_names,
)


class FakeLLM:
    model = "fake"

    def __init__(self, outputs: list[str], available: bool = True):
        self.outputs = list(outputs)
        self.calls: list[list[dict[str, str]]] = []
        self._available = available

    def available(self) -> bool:
        return self._available

    def translate(self, messages, source_chars, timeout):
        self.calls.append(messages)
        return self.outputs.pop(0)


class FakeCollection:
    def __init__(self):
        self.docs: dict[str, dict] = {}

    def find(self, filt, projection=None):
        return [{"_id": k, **v} for k, v in self.docs.items() if k in filt["_id"]["$in"]]

    def replace_one(self, filt, doc, upsert=False):
        self.docs[filt["_id"]] = doc


def request(texts, target="es", **kw):
    return TranslateRequest(target=target, texts=texts, **kw)


def test_names_in_prefers_longest_and_whole_words():
    text = "Luke Skywalker joins Han Solo. Lukewarm tea."
    assert names_in(text, ["Luke", "Luke Skywalker", "Han Solo", "Leia"]) == [
        "Luke Skywalker",
        "Han Solo",
    ]


@pytest.mark.parametrize(
    ("output", "expected"),
    [
        ("Traducción: Un hombre vuelve a casa.", "Un hombre vuelve a casa."),
        ("Here is the translation:\nUn hombre vuelve a casa.", "Un hombre vuelve a casa."),
        ('"Un hombre vuelve a casa."', "Un hombre vuelve a casa."),
        ("", None),
    ],
)
def test_clean_output(output, expected):
    assert clean_output("A man comes back home.", output) == expected


def test_clean_output_rejects_wild_length():
    source = "A long enough plot about a man who comes back home after the war."
    assert clean_output(source, "Sí.") is None


def test_unsupported_language():
    with pytest.raises(UnsupportedLanguage):
        Translator(FakeLLM([]), None, 10).translate(request(["Hello"], target="xx"))


def test_translates_caches_and_skips_trivial_texts():
    llm = FakeLLM(["Un clásico."])
    cache = FakeCollection()
    translator = Translator(llm, cache, 10)

    res = translator.translate(request(["A classic.", "", "10/10"]))
    assert res.translations == ["Un clásico.", "", "10/10"]
    assert cache_key("es", "A classic.") in cache.docs

    # La segunda vez sale de la caché, sin LLM.
    again = Translator(FakeLLM([], available=False), cache, 10).translate(request(["A classic."]))
    assert again.translations == ["Un clásico."]


def test_cached_only_does_not_call_llm():
    llm = FakeLLM([], available=False)
    res = Translator(llm, FakeCollection(), 10).translate(request(["Hello"], cachedOnly=True))
    assert res.translations == [None]
    assert llm.calls == []


def test_llm_unavailable_raises():
    with pytest.raises(LLMUnavailable):
        Translator(FakeLLM([], available=False), None, 10).translate(request(["Hello"]))


def test_mask_and_unmask_names():
    masked, marks = mask_names("The Godfather's empire, not The Godfathers.", ["The Godfather"])
    assert masked == "[T1]'s empire, not The Godfathers."
    assert unmask_names("el imperio de [T1]", marks) == "el imperio de The Godfather"


def test_keep_names_in_prompt_and_retry_with_placeholders_when_lost():
    llm = FakeLLM(
        [
            "El Padrino cuenta la historia de Vito Corleone.",
            "[T1] cuenta la historia de Vito Corleone.",
        ]
    )
    res = Translator(llm, None, 10).translate(
        request(
            ["The Godfather tells the story of Vito Corleone."],
            keep=["The Godfather", "Vito Corleone", "Al Pacino"],
        )
    )
    assert res.translations == ["The Godfather cuenta la historia de Vito Corleone."]
    system = llm.calls[0][0]["content"]
    assert "The Godfather; Vito Corleone" in system
    assert "Al Pacino" not in system
    assert llm.calls[1][1]["content"] == "[T1] tells the story of Vito Corleone."


def test_keeps_first_output_if_placeholders_are_lost():
    llm = FakeLLM(["El Padrino es un clásico del cine.", "Un clásico del cine y algo más."])
    res = Translator(llm, None, 10).translate(
        request(["The Godfather is a film classic."], keep=["The Godfather"])
    )
    assert res.translations == ["El Padrino es un clásico del cine."]
