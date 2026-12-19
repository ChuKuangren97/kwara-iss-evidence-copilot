"""Model providers behind one small interface.

"mock" adapters are deterministic and offline, for tests and development. "openrouter" adapters call the live API.
Every stored output records the provider and model it came from, so mocked results are never mistaken for model output.
"""
import hashlib
import json
import math
import re

import httpx

OPENROUTER = "https://openrouter.ai/api/v1"
MOCK = "mock"
_STOP = set("a an and are as at be been by for from had has have in is it its of on or that the this to was were will with "
            "which who after before during each than then there these those not no".split())


class ProviderError(Exception):
    """A provider call failed. `retryable` says whether a new attempt may succeed."""

    def __init__(self, code: str, message: str, retryable: bool):
        super().__init__(message)
        self.code, self.retryable = code, retryable


def _tokens(text: str) -> list[str]:
    words = [w.rstrip("s") if len(w) > 4 else w for w in re.findall(r"[a-z][a-z\-]{2,}", text.lower())]
    return [w for w in words if w not in _STOP]


class MockEmbedder:
    """Feature hashing of content words into 768 dimensions: shared words give higher cosine similarity.
    Deterministic and offline; a stand-in for retrieval tests, not a semantic model."""
    provider, model = MOCK, "mock-hashing-768"

    def __init__(self, dimensions: int = 768):
        self.dimensions = dimensions

    def embed(self, texts: list[str]) -> list[list[float]]:
        out = []
        for text in texts:
            v = [0.0] * self.dimensions
            for tok in _tokens(text):
                h = int.from_bytes(hashlib.sha256(tok.encode()).digest()[:8], "big")
                v[h % self.dimensions] += 1.0 if (h >> 63) else -1.0
            norm = math.sqrt(sum(x * x for x in v)) or 1.0
            out.append([x / norm for x in v])
        return out


class OpenRouterEmbedder:
    provider = "openrouter"

    def __init__(self, api_key: str, model: str, dimensions: int, client: httpx.Client | None = None):
        self.model, self.dimensions = model, dimensions
        self._client = client or httpx.Client(timeout=30)
        self._headers = {"Authorization": f"Bearer {api_key}"}

    def embed(self, texts: list[str]) -> list[list[float]]:
        data = _post(self._client, f"{OPENROUTER}/embeddings", self._headers, {"model": self.model, "input": texts})
        vectors = [d["embedding"] for d in sorted(data["data"], key=lambda d: d["index"])]
        if len(vectors) != len(texts) or any(len(v) != self.dimensions for v in vectors):
            raise ProviderError("embedding_dimension_mismatch",
                                f"Expected {len(texts)} vectors of {self.dimensions}", retryable=False)
        return vectors


class OpenRouterLLM:
    provider = "openrouter"

    def __init__(self, api_key: str, model: str, client: httpx.Client | None = None, reasoning_effort: str | None = None):
        self.model, self._effort = model, reasoning_effort
        self._client = client or httpx.Client(timeout=90)  # under the 120 s the web proxy waits
        self._headers = {"Authorization": f"Bearer {api_key}"}

    def complete_json(self, system: str, user: str, schema_name: str, schema: dict) -> dict:
        body = {"model": self.model, "temperature": 0,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "response_format": {"type": "json_schema", "json_schema": {"name": schema_name, "strict": True, "schema": schema}},
                "provider": {"require_parameters": True}}  # route only to endpoints that enforce the schema
        if self._effort:
            body["reasoning"] = {"effort": self._effort}
        data = _post(self._client, f"{OPENROUTER}/chat/completions", self._headers, body)
        try:
            message = data["choices"][0]["message"]
            if message.get("refusal"):
                raise ProviderError("model_refused", "The model declined to answer", retryable=True)
            return json.loads(message["content"])
        except (KeyError, IndexError, TypeError, AttributeError, json.JSONDecodeError):
            raise ProviderError("invalid_output", "Model did not return JSON", retryable=True) from None


def _post(client: httpx.Client, url: str, headers: dict, body: dict) -> dict:
    try:
        r = client.post(url, headers=headers, json=body)
    except httpx.HTTPError as e:
        raise ProviderError("provider_unreachable", type(e).__name__, retryable=True) from None
    if r.status_code in (408, 429) or r.status_code >= 500:
        raise ProviderError("provider_error", f"HTTP {r.status_code}", retryable=True)
    if r.status_code >= 400:
        raise ProviderError("provider_rejected", f"HTTP {r.status_code}", retryable=False)
    try:
        return r.json()
    except ValueError:
        raise ProviderError("invalid_output", "Provider reply was not JSON", retryable=True) from None


def embedder(settings):
    if settings.embedding_provider == MOCK:
        return MockEmbedder(settings.embedding_dimensions)
    if settings.embedding_provider == "openrouter":
        return OpenRouterEmbedder(settings.require("openrouter_api_key"), settings.embedding_model, settings.embedding_dimensions)
    raise RuntimeError(f"Unknown EMBEDDING_PROVIDER: {settings.embedding_provider}")


def llm(settings):
    """None means the deterministic mock analysis; otherwise a live model."""
    if settings.llm_provider == MOCK:
        return None
    if settings.llm_provider == "openrouter":
        return OpenRouterLLM(settings.require("openrouter_api_key"), settings.require("llm_model"),
                             reasoning_effort=settings.llm_reasoning_effort)
    raise RuntimeError(f"Unknown LLM_PROVIDER: {settings.llm_provider}")


def vector_literal(v: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"
