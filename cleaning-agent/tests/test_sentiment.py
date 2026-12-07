import json
from collections.abc import Callable

import httpx
import pytest

from cleaning_agent.sentiment import (
    OllamaSentimentClient,
    SentimentError,
    lexical_fallback,
)


def _client(handler: Callable[[httpx.Request], httpx.Response]) -> httpx.Client:
    return httpx.Client(
        base_url="http://ollama",
        transport=httpx.MockTransport(handler),
    )


def test_ollama_inference_accepts_only_valid_structured_output() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert request.url.path == "/api/chat"
        assert body["model"] == "qwen2.5:1.5b"
        assert body["stream"] is False
        return httpx.Response(
            200,
            json={
                "message": {
                    "content": json.dumps(
                        {"rating": 5, "justification": "The review is strongly positive."}
                    )
                }
            },
        )

    with (
        _client(handle) as http,
        OllamaSentimentClient("http://ollama", "qwen2.5:1.5b", client=http) as ollama,
    ):
        result = ollama.infer("I loved this film.")

    assert result.rating == 5
    assert result.source == "llm"
    assert result.llm_model == "qwen2.5:1.5b"


@pytest.mark.parametrize(
    "content",
    [
        '{"rating": 0, "justification": "invalid range"}',
        '{"rating": 6, "justification": "invalid range"}',
        '{"rating": true, "justification": "bool is not an integer rating"}',
        '{"rating": 4.5, "justification": "must be an integer"}',
        '{"rating": 4, "justification": "  "}',
        "not-json",
    ],
)
def test_ollama_rejects_invalid_ratings_and_justifications(content: str) -> None:
    def handle(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"message": {"content": content}})

    with (
        _client(handle) as http,
        OllamaSentimentClient("http://ollama", "model", client=http) as ollama,
        pytest.raises(SentimentError),
    ):
        ollama.infer("A review")


def test_unavailable_ollama_uses_bounded_deterministic_fallback() -> None:
    def handle(_: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": "model unavailable"})

    with (
        _client(handle) as http,
        OllamaSentimentClient("http://ollama", "model", client=http) as ollama,
    ):
        result = ollama.infer_with_fallback("This was a terrible and boring film.")

    assert result.source == "fallback"
    assert result.rating == 1
    assert 1 <= result.rating <= 5
    assert "Fallback léxico determinístico" in result.reason


def test_readiness_requires_the_configured_model() -> None:
    def handle(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"models": [{"name": "other-model"}]})

    with (
        _client(handle) as http,
        OllamaSentimentClient("http://ollama", "wanted-model", client=http) as ollama,
    ):
        assert not ollama.wait_until_available(0)


def test_lexical_fallback_handles_negation_and_neutral_reviews() -> None:
    assert lexical_fallback("not good").rating == 2
    assert lexical_fallback("A movie").rating == 3
