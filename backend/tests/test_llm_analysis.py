"""Evidence analysis through the API with a live model configured. The provider's HTTP replies are simulated."""
import json

import httpx
import pytest
from pydantic import SecretStr

from ai import providers
from ai.agent.contracts import strict_definition
from app.core.config import Settings, settings
from tests.conftest import A

MODEL = "vendor/model:free"


def test_provider_is_built_from_configuration():
    assert providers.llm(Settings(_env_file=None, llm_provider="mock")) is None
    llm = providers.llm(Settings(_env_file=None, llm_provider="openrouter", llm_model=MODEL, openrouter_api_key="k"))
    assert (llm.provider, llm.model) == ("openrouter", MODEL)
    with pytest.raises(RuntimeError, match="LLM_MODEL"):
        providers.llm(Settings(_env_file=None, llm_provider="openrouter", llm_model=None, openrouter_api_key="k"))


def test_schema_sent_to_the_provider_is_strict_and_minimal():
    schema = strict_definition("EvidenceAnalysisOutput")
    text = json.dumps(schema)
    assert not any(f'"{k}"' in text for k in ("allOf", "if", "minLength", "minItems", "format"))
    assert set(schema["$defs"]) == {"ModelFindingClassification", "ModelEvidenceLink", "EvidenceRole"}


def reply(content, **message):
    return lambda request: httpx.Response(200, json={"choices": [{"message": {"content": content, **message}}]})


def grounded(request, evidence_id=None):
    sent = json.loads(json.loads(request.content)["messages"][1]["content"])
    finding = {"classification": "potential_risk", "statement": "Written by the model.", "why_it_matters": "w", "next_step": "n",
               "evidence_links": [{"role": "supports", "rationale": "r", "expected_evidence": None,
                                   "evidence_item_id": evidence_id or sent["evidence"][0]["id"]}]}
    return reply(json.dumps({"findings": [finding], "limitations": []}))(request)


def timeout(request):
    raise httpx.ReadTimeout("slow", request=request)


@pytest.fixture
def model(monkeypatch, db):
    """Turn the live provider on; `model.handler` decides what it answers. Records the database role during each call."""
    class Model:
        handler = staticmethod(grounded)
        roles: list = []

    def transport(request):
        Model.roles.append(db.execute("select current_user as r").fetchone()["r"])
        return Model.handler(request)

    monkeypatch.setattr(settings, "llm_provider", "openrouter")
    monkeypatch.setattr(providers, "llm", lambda s: providers.OpenRouterLLM(
        "test-key", MODEL, client=httpx.Client(transport=httpx.MockTransport(transport))))
    return Model


def analyse(api, case):
    r = api(A, "POST", f"/investigations/{case}/executions", json={"workflow_name": "evidence_analysis"})
    assert r.status_code == 202, r.text
    return r.json()


def test_model_findings_are_recorded_as_model_output(api, model, case):
    execution = analyse(api, case)
    attempt = execution["attempts"][-1]
    assert (execution["status"], attempt["provider"], attempt["model"]) == ("completed", "openrouter", MODEL)
    findings = api(A, "GET", f"/investigations/{case}/findings").json()["items"]
    assert [(f["statement"], f["provider"], f["human_review_status"]) for f in findings] == \
        [("Written by the model.", "openrouter", "pending")]
    assert api(A, "GET", f"/investigations/{case}").json()["status"] == "finding_review"
    assert model.roles and "authenticated" not in model.roles  # no request transaction was open during the call


@pytest.mark.parametrize("handler,code", [
    (reply("not json"), "invalid_output"),
    (reply('{"findings": "none"}'), "invalid_output"),
    (lambda r: grounded(r, evidence_id="00000000-0000-4000-8000-000000000000"), "invalid_output"),
    (reply(None, refusal="I cannot help"), "model_refused"),
    (lambda r: httpx.Response(429), "provider_error"),
    (timeout, "provider_unreachable"),
], ids=["not-json", "wrong-shape", "invented-evidence", "refusal", "rate-limit", "timeout"])
def test_failure_records_no_findings_and_can_be_retried(api, model, case, handler, code):
    model.handler = handler
    execution = analyse(api, case)
    attempt = execution["attempts"][-1]
    assert (attempt["status"], attempt["error_code"], attempt["provider"]) == ("failed", code, "openrouter")
    assert api(A, "GET", f"/investigations/{case}/findings").json()["items"] == []
    model.handler = grounded
    r = api(A, "POST", f"/executions/{execution['id']}/retry", json={"reason": "again"})
    assert r.status_code == 202, r.text
    assert [(a["status"], a["provider"]) for a in r.json()["attempts"]] == [("failed", "openrouter"), ("completed", "openrouter")]


def test_missing_model_configuration_records_nothing(api, monkeypatch, case):
    monkeypatch.setattr(settings, "llm_provider", "openrouter")
    monkeypatch.setattr(settings, "openrouter_api_key", SecretStr("test-key"))
    monkeypatch.setattr(settings, "llm_model", None)
    r = api(A, "POST", f"/investigations/{case}/executions", json={"workflow_name": "evidence_analysis"})
    assert r.status_code == 503 and "LLM_MODEL" in r.text
    assert api(A, "GET", f"/investigations/{case}/executions").json()["items"] == []
