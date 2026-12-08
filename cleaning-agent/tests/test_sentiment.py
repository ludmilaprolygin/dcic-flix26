import json
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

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


def test_ollama_batch_inference_preserves_ids_and_validates_each_result() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        input_reviews = json.loads(body["messages"][1]["content"])["reviews"]
        assert [review["id"] for review in input_reviews] == [0, 1]
        assert body["options"]["num_predict"] == 240
        assert request.extensions["timeout"]["read"] == 60
        return httpx.Response(
            200,
            json={
                "message": {
                    "content": json.dumps(
                        {
                            "results": [
                                {
                                    "id": 1,
                                    "rating": 1,
                                    "justification": "The review is negative.",
                                },
                                {
                                    "id": 0,
                                    "rating": 5,
                                    "justification": "The review is positive.",
                                },
                            ]
                        }
                    )
                }
            },
        )

    with (
        _client(handle) as http,
        OllamaSentimentClient("http://ollama", "model", client=http) as ollama,
    ):
        results = ollama.infer_batch(["Loved it", "Hated it"])

    assert [result.rating for result in results] == [5, 1]
    assert all(result.source == "llm" for result in results)


def test_invalid_batch_uses_fallback_and_retries_the_next_batch() -> None:
    requests = 0

    def handle(_: httpx.Request) -> httpx.Response:
        nonlocal requests
        requests += 1
        if requests == 1:
            return httpx.Response(200, json={"message": {"content": '{"results": ['}})
        return httpx.Response(
            200,
            json={
                "message": {
                    "content": json.dumps(
                        {
                            "results": [
                                {
                                    "id": 0,
                                    "rating": 5,
                                    "justification": "The review is positive.",
                                }
                            ]
                        }
                    )
                }
            },
        )

    with (
        _client(handle) as http,
        OllamaSentimentClient("http://ollama", "model", client=http) as ollama,
    ):
        first = ollama.infer_batch_with_fallback(["A great movie"])
        second = ollama.infer_batch_with_fallback(["A terrible movie"])

    assert requests == 2
    assert first[0].source == "fallback"
    assert second[0].source == "llm"
    assert first[0].rating == 4
    assert second[0].rating == 5


def test_request_timeout_is_configurable() -> None:
    seen: dict[str, float] = {}

    def handle(request: httpx.Request) -> httpx.Response:
        seen["read"] = request.extensions["timeout"]["read"]
        return httpx.Response(
            200,
            json={
                "message": {
                    "content": json.dumps({"rating": 4, "justification": "Fine."})
                }
            },
        )

    with (
        _client(handle) as http,
        OllamaSentimentClient(
            "http://ollama", "model", client=http, request_timeout=25
        ) as ollama,
    ):
        ollama.infer("A review")

    assert seen["read"] == 25


def test_batch_inference_with_fallback_is_thread_safe() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        inputs = json.loads(body["messages"][1]["content"])["reviews"]
        return httpx.Response(
            200,
            json={
                "message": {
                    "content": json.dumps(
                        {
                            "results": [
                                {
                                    "id": item["id"],
                                    "rating": 4,
                                    "justification": "Grounded in the review.",
                                }
                                for item in inputs
                            ]
                        }
                    )
                }
            },
        )

    with (
        _client(handle) as http,
        OllamaSentimentClient("http://ollama", "model", client=http) as ollama,
    ):
        comments = [f"Review number {index}" for index in range(16)]
        with ThreadPoolExecutor(max_workers=4) as executor:
            results = list(
                executor.map(
                    lambda comment: ollama.infer_batch_with_fallback([comment])[0],
                    comments,
                )
            )

    assert [result.rating for result in results] == [4] * len(comments)
    assert all(result.source == "llm" for result in results)


def test_consecutive_batch_failures_eventually_disable_ollama() -> None:
    requests = 0

    def handle(_: httpx.Request) -> httpx.Response:
        nonlocal requests
        requests += 1
        return httpx.Response(503, json={"error": "model unavailable"})

    with (
        _client(handle) as http,
        OllamaSentimentClient("http://ollama", "model", client=http) as ollama,
    ):
        results = [
            ollama.infer_batch_with_fallback(["A great movie"])[0]
            for _ in range(3)
        ]

    assert requests == 2
    assert [result.source for result in results] == ["fallback", "fallback", "fallback"]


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
