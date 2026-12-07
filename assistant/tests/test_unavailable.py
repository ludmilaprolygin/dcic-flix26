"""El servicio degrada con mensajes controlados cuando el LLM falta o tarda."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from assistant import app as app_module
from assistant.chat import CUT_SHORT, TIMEOUT, UNAVAILABLE, ChatService
from assistant.config import Settings
from assistant.criteria import TitleIndex
from assistant.llm import LLMTimeout, LLMUnavailable, Ollama
from assistant.translate import TranslateRequest, Translator


class FakeCatalog:
    def titles(self):
        return TitleIndex([])

    def get_movies(self, ids):
        return []

    def find_by_names(self, names, exclude, limit):
        return []

    def find_candidates(self, criteria, exclude, limit):
        return []


class FakeLLM:
    model = "fake"

    def __init__(self, available=True, chunks=(), fail=None, translate_fail=None):
        self._available = available
        self._chunks = list(chunks)
        self._fail = fail
        self._translate_fail = translate_fail
        self.closed = False

    def available(self):
        return self._available

    def extract(self, request):
        return None

    def answer(self, messages):
        if self._fail:
            raise self._fail
        return "".join(self._chunks)

    def stream_answer(self, messages):
        try:
            yield from self._chunks
            if self._fail:
                raise self._fail
        finally:
            self.closed = True

    def translate(self, messages, source_chars, timeout):
        if self._translate_fail:
            raise self._translate_fail
        return "Hola"


def settings(**overrides) -> Settings:
    return Settings(mongodb_uri="mongodb://unused", **overrides)


@pytest.fixture
def client():
    # Sin `with`: no corre el lifespan (no hay Mongo ni Ollama).
    return TestClient(app_module.app)


def use(llm, **overrides):
    app_module.app.state.llm = llm
    app_module.app.state.catalog = FakeCatalog()
    app_module.app.state.chat = ChatService(settings(**overrides), FakeCatalog(), llm)
    app_module.app.state.translator = Translator(llm, None, 10)


def events(res) -> list[dict]:
    return [json.loads(line) for line in res.text.splitlines() if line.strip()]


ASK = {"messages": [{"role": "user", "content": "Recomendame algo de terror"}]}


def test_healthz_does_not_depend_on_llm(client):
    use(FakeLLM(available=False))
    assert client.get("/healthz").json() == {"status": "ok"}


def test_chat_returns_503_with_message_when_model_missing(client):
    use(FakeLLM(available=False))
    for path in ("/chat", "/chat/stream"):
        res = client.post(path, json=ASK)
        assert res.status_code == 503
        assert res.json() == {"error": UNAVAILABLE}


def test_chat_timeout_has_its_own_message(client):
    use(FakeLLM(fail=LLMTimeout("ReadTimeout")))
    res = client.post("/chat", json=ASK)
    assert res.status_code == 503
    assert res.json() == {"error": TIMEOUT}


def test_stream_timeout_before_first_token(client):
    use(FakeLLM(fail=LLMTimeout("ReadTimeout")))
    res = client.post("/chat/stream", json=ASK)
    assert res.status_code == 200
    assert events(res) == [{"type": "error", "error": TIMEOUT}]


def test_stream_connection_lost_midway(client):
    use(FakeLLM(chunks=["Te recomiendo "], fail=LLMUnavailable("ConnectError")))
    assert events(client.post("/chat/stream", json=ASK))[-1] == {
        "type": "error",
        "error": UNAVAILABLE,
    }


def test_stream_timeout_midway_keeps_partial_answer(client):
    use(FakeLLM(chunks=["Te recomiendo ", "una de terror."], fail=LLMTimeout("ReadTimeout")))
    last = events(client.post("/chat/stream", json=ASK))[-1]
    assert last["type"] == "done"
    assert last["reply"].startswith("Te recomiendo una de terror.")
    assert last["reply"].endswith(CUT_SHORT)


def test_stream_stops_at_total_deadline(client):
    llm = FakeLLM(chunks=["Uno. ", "Dos. ", "Tres."])
    use(llm, chat_max_seconds=0)
    evs = events(client.post("/chat/stream", json=ASK))
    assert [e["type"] for e in evs] == ["delta", "done"]
    assert evs[-1]["reply"] == "Uno.\n\n" + CUT_SHORT
    assert llm.closed  # se cerró la conexión con el modelo


def test_translate_503_when_model_missing(client):
    use(FakeLLM(available=False))
    res = client.post("/translate", json={"target": "es", "texts": ["Hello there"]})
    assert res.status_code == 503
    assert "error" in res.json()


def test_translate_cached_only_works_without_model(client):
    use(FakeLLM(available=False))
    res = client.post(
        "/translate", json={"target": "es", "texts": ["Hello there"], "cachedOnly": True}
    )
    assert res.status_code == 200
    assert res.json() == {"target": "es", "translations": [None]}


def test_translate_timeout_is_controlled(client):
    use(FakeLLM(translate_fail=LLMTimeout("ReadTimeout")))
    res = client.post("/translate", json={"target": "es", "texts": ["Hello there"]})
    assert res.status_code == 503


def test_translator_out_of_time_raises_timeout():
    with pytest.raises(LLMTimeout):
        Translator(FakeLLM(), None, 0).translate(
            TranslateRequest(target="es", texts=["Hello there"])
        )


def test_ollama_timeout_maps_to_llm_timeout():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    llm = Ollama("http://llm", "m", timeout=1, extract_timeout=1)
    llm._http = httpx.Client(base_url="http://llm", transport=httpx.MockTransport(handler))
    llm._available = (float("inf"), True)
    with pytest.raises(LLMTimeout):
        llm.answer([{"role": "user", "content": "hola"}])
    with pytest.raises(LLMTimeout):
        list(llm.stream_answer([{"role": "user", "content": "hola"}]))
    # Un timeout no marca el modelo como ausente (sigue cargado, sólo tardó).
    assert llm._available[1] is True


def test_ollama_connection_error_marks_unavailable():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    llm = Ollama("http://llm", "m", timeout=1, extract_timeout=1)
    llm._http = httpx.Client(base_url="http://llm", transport=httpx.MockTransport(handler))
    llm._available = (float("inf"), True)
    with pytest.raises(LLMUnavailable) as info:
        llm.answer([{"role": "user", "content": "hola"}])
    assert not isinstance(info.value, LLMTimeout)
    assert llm._available[1] is False
