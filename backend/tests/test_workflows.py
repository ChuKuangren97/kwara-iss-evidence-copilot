import json

import pytest

from ai.agent.contracts import caveat, validate
from app.core.errors import ApiError
from app.services.investigations import workflows
from scripts.seed import ROOT
from tests.conftest import A, B, HC_RECORDS, HC_WATER, PHC, REVIEWER, S7, acting, confirm_all, doc_key

EXPECTED = json.loads((ROOT / "data/synthetic/expected-results/s7_evidence_analysis.json").read_text(encoding="utf-8"))
USER = {"id": A, "role": "supervisor"}


class FakeLLM:
    """A stand-in live model returning a fixed reply, to test validation of model output."""
    provider, model = "test-double", "fake-model"

    def __init__(self, reply):
        self.reply = reply

    def complete_json(self, system, user, name, schema):
        return self.reply


def analyse(api):
    r = api(A, "POST", f"/investigations/{S7}/executions", json={"workflow_name": "evidence_analysis"})
    assert r.status_code == 202, r.text
    return r.json()


def shape(db, finding):
    links = [{"role": l["role"], "expected": l["expected_evidence"]} if l["role"] == "missing"
             else {"role": l["role"], "document": doc_key(db, l["evidence_item_id"])} for l in finding["evidence_links"]]
    return {"classification": finding["classification"], "links": sorted(links, key=json.dumps)}


def test_analysis_matches_expected_results(api, db):
    execution = analyse(api)
    attempt = execution["attempts"][0]
    assert (execution["status"], attempt["provider"], attempt["model"], attempt["is_complete"]) == \
        ("completed", "mock", "rules-v1", True)
    validate("EvidenceAnalysisOutput", attempt["output"])
    findings = api(A, "GET", f"/investigations/{S7}/findings").json()["items"]
    got = sorted((shape(db, f) for f in findings), key=json.dumps)
    want = sorted(({"classification": f["classification"], "links": sorted(f["links"], key=json.dumps)}
                   for f in EXPECTED["findings"]), key=json.dumps)
    assert got == want
    assert all(f["provider"] == "mock" and f["human_review_status"] == "pending" for f in findings)
    assert api(A, "GET", f"/investigations/{S7}").json()["status"] == "finding_review"


def test_every_finding_is_traceable(api):
    analyse(api)
    for f in api(A, "GET", f"/investigations/{S7}/findings").json()["items"]:
        assert f["evidence_links"], f
        for link in f["evidence_links"]:
            assert (link["evidence_item_id"] is None) == (link["role"] == "missing")
            if link["role"] == "missing":
                assert link["expected_evidence"]
            else:
                assert api(A, "GET", f"/evidence/{link['evidence_item_id']}").status_code == 200
    assert not any(f["classification"] == "confirmed_finding" for f in api(A, "GET", f"/investigations/{S7}/findings").json()["items"])


def test_analysis_permissions_and_gates(api, db):
    url = f"/investigations/{S7}/executions"
    assert api(REVIEWER, "POST", url, json={"workflow_name": "evidence_analysis"}).status_code == 403
    assert api(B, "POST", url, json={"workflow_name": "evidence_analysis"}).status_code == 404
    assert api(A, "POST", url, json={"workflow_name": "historical_intelligence"}).status_code == 409  # wrong stage
    assert api(A, "POST", url, json={"workflow_name": "corrective_action"}).status_code == 409  # Phase 5
    empty = api(A, "POST", "/investigations", json={"facility_id": str(PHC[1]), "objective": "x",
                                                     "supervision_period": "2026-R3"}).json()
    assert api(A, "POST", f"/investigations/{empty['id']}/executions",
               json={"workflow_name": "evidence_analysis"}).status_code == 409  # initiated, nothing linked


def test_invalid_model_output_fails_the_attempt_and_retry_keeps_history(db):
    bad = {"findings": [{"classification": "confirmed_finding", "statement": "s", "why_it_matters": "w", "next_step": "n",
                         "evidence_links": []}], "limitations": []}
    invented = {"findings": [{"classification": "potential_risk", "statement": "s", "why_it_matters": "w", "next_step": "n",
                              "evidence_links": [{"role": "supports", "rationale": "r", "expected_evidence": None,
                                                  "evidence_item_id": "00000000-0000-4000-8000-000000000000"}]}], "limitations": []}
    with acting(db, A):
        for reply in (bad, invented):
            ex = workflows.start(db, USER, S7, "evidence_analysis", llm=FakeLLM(reply))
            attempt = ex["attempts"][-1]
            assert (attempt["status"], attempt["error_code"], attempt["retryable"]) == ("failed", "invalid_output", True)
            assert (attempt["provider"], attempt["model"]) == ("test-double", "fake-model")
            assert db.execute("select count(*) from iss.finding where investigation_id = %s", [S7]).fetchone()["count"] == 0
        assert db.execute("select status from iss.investigation where id = %s", [S7]).fetchone()["status"] == "analysis"
        ex = workflows.retry(db, USER, ex["id"])  # retried with the mock: a new attempt, the failed one kept
    assert [(a["attempt_number"], a["status"], a["provider"]) for a in ex["attempts"]] == \
        [(1, "failed", "test-double"), (2, "completed", "mock")]
    assert db.execute("select status from iss.investigation where id = %s", [S7]).fetchone()["status"] == "finding_review"


def historical(api):
    return api(A, "POST", f"/investigations/{S7}/executions", json={"workflow_name": "historical_intelligence"})


def test_historical_needs_reviewed_findings(api, db):
    analyse(api)
    assert historical(api).json()["error"]["code"] == "gate_not_satisfied"  # all pending
    confirm_all(db, S7, "rejected")
    assert historical(api).json()["error"]["code"] == "gate_not_satisfied"  # none confirmed


def test_historical_retrieves_only_shared_summary_with_caveat(api, db):
    analyse(api)
    confirm_all(db, S7)
    r = historical(api)
    assert r.status_code == 202, r.text
    attempt = r.json()["attempts"][0]
    assert attempt["status"] == "completed" and attempt["output"]["retrieval"]["embedding_provider"] == "mock"
    validate("HistoricalIntelligenceOutput", attempt["output"])
    comparisons = api(A, "GET", f"/investigations/{S7}/comparisons").json()["items"]
    findings = {f["id"]: f["classification"] for f in api(A, "GET", f"/investigations/{S7}/findings").json()["items"]}
    assert sorted(findings[c["finding_id"]] for c in comparisons) == sorted(EXPECTED["historical"]["retrieved_for"])
    assert {c["historical_case_id"] for c in comparisons} == {str(HC_WATER)}
    assert str(HC_RECORDS) not in json.dumps(attempt["output"])
    for c in comparisons:
        assert c["causation_caveat"] == caveat() and c["provider"] == "mock"
        assert "not shown to suit this facility" in c["transferability_assessment"]
        assert "does not establish a cause" in c["differences"]
    # Supervisor A has no scope over PHC 04: nothing identifying it reaches A, and its original stays closed.
    text = json.dumps(comparisons) + json.dumps(attempt["output"])
    for secret in ("Demo PHC 04", "Demo LGA Central", str(PHC[4]), "phc04"):
        assert secret not in text
    assert api(A, "GET", f"/historical-cases/{HC_WATER}/source").status_code == 404
    assert api(A, "GET", f"/historical-cases/{HC_WATER}").json()["reference"] == EXPECTED["historical"]["case"]


def test_unshared_or_stale_summaries_are_not_retrieved(api, db):
    analyse(api)
    confirm_all(db, S7)
    db.execute("update iss.historical_case_summary set sharing_status = 'draft' where historical_case_id = %s", [HC_WATER])
    attempt = historical(api).json()["attempts"][0]
    assert attempt["status"] == "completed" and attempt["output"]["comparisons"] == []
    assert attempt["output"]["limitations"]  # "no sufficiently similar shared case" is stated, not hidden
    db.execute("update iss.historical_case_summary set sharing_status = 'shared', context = context || ' Changed.' "
               "where historical_case_id = %s", [HC_WATER])  # content changed: embedding is stale until re-indexed
    with acting(db, A):
        from ai.providers import MockEmbedder
        from ai.retrieval import search
        assert search.cases(db, MockEmbedder(), "1", "water supply unreliable", "2026-R3", 5, 0.0)[1] == 1


def test_model_cannot_invent_comparisons(api, db):
    analyse(api)
    confirm_all(db, S7)
    finding = api(A, "GET", f"/investigations/{S7}/findings").json()["items"][0]["id"]
    invented = {"comparisons": [{"finding_id": finding, "historical_case_id": str(HC_RECORDS), "similarity_score": 0.99,
                                 "similarity": "s", "differences": "d", "transferability_assessment": "t",
                                 "similarity_confidence": "high", "causation_caveat": caveat()}],
                "retrieval": {"embedding_provider": "mock", "embedding_model": "m", "embedding_version": "1",
                              "candidates_considered": 2}, "limitations": []}
    with acting(db, A):
        ex = workflows.start(db, USER, S7, "historical_intelligence", llm=FakeLLM(invented))
    assert ex["attempts"][0]["error_code"] == "invalid_output"
    assert db.execute("select count(*) from iss.case_comparison where investigation_id = %s", [S7]).fetchone()["count"] == 0
    with pytest.raises(ApiError), acting(db, A):
        workflows.retry(db, {"id": A, "role": "reviewer"}, ex["id"])
