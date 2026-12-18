import json
import math

import httpx
import pytest

from ai import providers


def cos(a, b):
    return sum(x * y for x, y in zip(a, b))


def test_mock_embedder_is_deterministic_normalised_and_word_sensitive():
    e = providers.MockEmbedder()
    water, water2, records = e.embed(["Unreliable water supply from the borehole pump",
                                      "The borehole pump water supply is unreliable",
                                      "Service registers incomplete for months"])
    assert len(water) == 768 and math.isclose(cos(water, water), 1, rel_tol=1e-9)
    assert e.embed(["Unreliable water supply from the borehole pump"])[0] == water
    assert cos(water, water2) > 0.8 > 0.2 > cos(water, records)
    assert (e.provider, e.model) == ("mock", "mock-hashing-768")


def transport(status=200, body=None, seen=None):
    def handler(request: httpx.Request):
        if seen is not None:
            seen.append(request)
        return httpx.Response(status, json=body or {})
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_openrouter_embedder_request_and_dimension_check():
    seen = []
    body = {"data": [{"index": 1, "embedding": [0.0] * 768}, {"index": 0, "embedding": [1.0] * 768}]}
    e = providers.OpenRouterEmbedder("test-key", "thenlper/gte-base", 768, client=transport(body=body, seen=seen))
    vectors = e.embed(["a", "b"])
    assert vectors[0][0] == 1.0  # ordered by index
    req = seen[0]
    assert str(req.url) == "https://openrouter.ai/api/v1/embeddings"
    assert req.headers["authorization"] == "Bearer test-key"
    assert json.loads(req.content) == {"model": "thenlper/gte-base", "input": ["a", "b"]}
    short = providers.OpenRouterEmbedder("k", "m", 768, client=transport(body={"data": [{"index": 0, "embedding": [0.0] * 512}]}))
    with pytest.raises(providers.ProviderError) as e:
        short.embed(["a"])
    assert e.value.code == "embedding_dimension_mismatch" and not e.value.retryable


@pytest.mark.parametrize("status,retryable", [(429, True), (503, True), (401, False), (400, False)])
def test_provider_http_errors(status, retryable):
    e = providers.OpenRouterEmbedder("k", "m", 768, client=transport(status=status))
    with pytest.raises(providers.ProviderError) as err:
        e.embed(["a"])
    assert err.value.retryable is retryable


def test_openrouter_llm_parses_json_and_rejects_non_json():
    ok = {"choices": [{"message": {"content": '{"findings": [], "limitations": []}'}}]}
    llm = providers.OpenRouterLLM("k", "some/model", client=transport(body=ok))
    assert llm.complete_json("s", "u", "X", {"type": "object"}) == {"findings": [], "limitations": []}
    bad = providers.OpenRouterLLM("k", "some/model", client=transport(body={"choices": [{"message": {"content": "not json"}}]}))
    with pytest.raises(providers.ProviderError) as e:
        bad.complete_json("s", "u", "X", {})
    assert e.value.code == "invalid_output"


def test_provider_selection_needs_a_key_for_openrouter():
    from app.core.config import Settings
    s = Settings(_env_file=None, embedding_provider="openrouter", llm_provider="openrouter", llm_model="x/y")
    with pytest.raises(RuntimeError, match="OPENROUTER_API_KEY"):
        providers.embedder(s)
    assert providers.llm(Settings(_env_file=None)) is None
