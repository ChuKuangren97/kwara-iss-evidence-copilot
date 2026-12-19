import json

import pytest

from ai.agent.contracts import caveat, validate
from app.core.errors import ApiError
from app.services.investigations import workflows
from scripts.seed import ROOT
from tests.conftest import A, B, HC_RECORDS, HC_WATER, PHC, REVIEWER, acting, confirm_all, doc_key, new_attempt

EXPECTED = json.loads((ROOT / "data/synthetic/expected-results/s7_evidence_analysis.json").read_text(encoding="utf-8"))
USER = {"id": A, "role": "supervisor"}


class FakeLLM:
    """A stand-in live model returning a fixed reply, to test validation of model output."""
    provider, model = "test-double", "fake-model"

    def __init__(self, reply):
        self.reply = reply

    def complete_json(self, system, user, name, schema):
        return self.reply


def analyse(api, case):
    r = api(A, "POST", f"/investigations/{case}/executions", json={"workflow_name": "evidence_analysis"})
    assert r.status_code == 202, r.text
    return r.json()


def shape(db, finding):
    links = [{"role": l["role"], "expected": l["expected_evidence"]} if l["role"] == "missing"
             else {"role": l["role"], "document": doc_key(db, l["evidence_item_id"])} for l in finding["evidence_links"]]
    return {"classification": finding["classification"], "links": sorted(links, key=json.dumps)}


def test_analysis_matches_expected_results(api, db, case):
    execution = analyse(api, case)
    attempt = execution["attempts"][0]
    assert (execution["status"], attempt["provider"], attempt["model"], attempt["is_complete"]) == \
        ("completed", "mock", "rules-v1", True)
    validate("EvidenceAnalysisOutput", attempt["output"])
    findings = api(A, "GET", f"/investigations/{case}/findings").json()["items"]
    got = sorted((shape(db, f) for f in findings), key=json.dumps)
    want = sorted(({"classification": f["classification"], "links": sorted(f["links"], key=json.dumps)}
                   for f in EXPECTED["findings"]), key=json.dumps)
    assert got == want
    assert all(f["provider"] == "mock" and f["human_review_status"] == "pending" for f in findings)
    assert api(A, "GET", f"/investigations/{case}").json()["status"] == "finding_review"


def test_every_finding_is_traceable(api, case):
    analyse(api, case)
    for f in api(A, "GET", f"/investigations/{case}/findings").json()["items"]:
        assert f["evidence_links"], f
        for link in f["evidence_links"]:
            assert (link["evidence_item_id"] is None) == (link["role"] == "missing")
            if link["role"] == "missing":
                assert link["expected_evidence"]
            else:
                assert api(A, "GET", f"/evidence/{link['evidence_item_id']}").status_code == 200
    assert not any(f["classification"] == "confirmed_finding" for f in api(A, "GET", f"/investigations/{case}/findings").json()["items"])


def test_analysis_permissions_and_gates(api, db, case):
    url = f"/investigations/{case}/executions"
    assert api(REVIEWER, "POST", url, json={"workflow_name": "evidence_analysis"}).status_code == 403
    assert api(B, "POST", url, json={"workflow_name": "evidence_analysis"}).status_code == 404
    assert api(A, "POST", url, json={"workflow_name": "historical_intelligence"}).status_code == 409  # wrong stage
    assert api(A, "POST", url, json={"workflow_name": "corrective_action"}).status_code == 409  # wrong stage
    empty = api(A, "POST", "/investigations", json={"facility_id": str(PHC[1]), "objective": "x",
                                                     "supervision_period": "2026-R3"}).json()
    assert api(A, "POST", f"/investigations/{empty['id']}/executions",
               json={"workflow_name": "evidence_analysis"}).status_code == 409  # initiated, nothing linked


def test_invalid_model_output_fails_the_attempt_and_retry_keeps_history(db, case):
    bad = {"findings": [{"classification": "confirmed_finding", "statement": "s", "why_it_matters": "w", "next_step": "n",
                         "evidence_links": []}], "limitations": []}
    invented = {"findings": [{"classification": "potential_risk", "statement": "s", "why_it_matters": "w", "next_step": "n",
                              "evidence_links": [{"role": "supports", "rationale": "r", "expected_evidence": None,
                                                  "evidence_item_id": "00000000-0000-4000-8000-000000000000"}]}], "limitations": []}
    with acting(db, A):
        for reply in (bad, invented):
            ex = workflows.start(db, USER, case, "evidence_analysis", llm=FakeLLM(reply))
            attempt = ex["attempts"][-1]
            assert (attempt["status"], attempt["error_code"], attempt["retryable"]) == ("failed", "invalid_output", True)
            assert (attempt["provider"], attempt["model"]) == ("test-double", "fake-model")
            assert db.execute("select count(*) from iss.finding where investigation_id = %s", [case]).fetchone()["count"] == 0
        assert db.execute("select status from iss.investigation where id = %s", [case]).fetchone()["status"] == "analysis"
        ex = workflows.retry(db, USER, ex["id"])  # retried with the mock: a new attempt, the failed one kept
    assert [(a["attempt_number"], a["status"], a["provider"]) for a in ex["attempts"]] == \
        [(1, "failed", "test-double"), (2, "completed", "mock")]
    assert db.execute("select status from iss.investigation where id = %s", [case]).fetchone()["status"] == "finding_review"


def historical(api, case):
    return api(A, "POST", f"/investigations/{case}/executions", json={"workflow_name": "historical_intelligence"})


def test_historical_needs_reviewed_findings(api, db, case):
    analyse(api, case)
    assert historical(api, case).json()["error"]["code"] == "gate_not_satisfied"  # all pending
    confirm_all(db, case, "rejected")
    assert historical(api, case).json()["error"]["code"] == "gate_not_satisfied"  # none confirmed


def test_historical_retrieves_only_shared_summary_with_caveat(api, db, case):
    analyse(api, case)
    confirm_all(db, case)
    r = historical(api, case)
    assert r.status_code == 202, r.text
    attempt = r.json()["attempts"][0]
    assert attempt["status"] == "completed" and attempt["output"]["retrieval"]["embedding_provider"] == "mock"
    validate("HistoricalIntelligenceOutput", attempt["output"])
    comparisons = api(A, "GET", f"/investigations/{case}/comparisons").json()["items"]
    findings = {f["id"]: f["classification"] for f in api(A, "GET", f"/investigations/{case}/findings").json()["items"]}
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


def test_unshared_or_stale_summaries_are_not_retrieved(api, db, case):
    analyse(api, case)
    confirm_all(db, case)
    db.execute("update iss.historical_case_summary set sharing_status = 'draft' where historical_case_id = %s", [HC_WATER])
    attempt = historical(api, case).json()["attempts"][0]
    assert attempt["status"] == "completed" and attempt["output"]["comparisons"] == []
    assert attempt["output"]["limitations"]  # "no sufficiently similar shared case" is stated, not hidden
    db.execute("update iss.historical_case_summary set sharing_status = 'shared', context = context || ' Changed.' "
               "where historical_case_id = %s", [HC_WATER])  # content changed: embedding is stale until re-indexed
    with acting(db, A):
        from ai.providers import MockEmbedder
        from ai.retrieval import search
        assert search.cases(db, MockEmbedder(), "1", "water supply unreliable", "2026-R3", 5, 0.0)[1] == 1


def test_model_cannot_invent_comparisons(api, db, case):
    analyse(api, case)
    confirm_all(db, case)
    finding = api(A, "GET", f"/investigations/{case}/findings").json()["items"][0]["id"]
    invented = {"comparisons": [{"finding_id": finding, "historical_case_id": str(HC_RECORDS), "similarity_score": 0.99,
                                 "similarity": "s", "differences": "d", "transferability_assessment": "t",
                                 "similarity_confidence": "high", "causation_caveat": caveat()}],
                "retrieval": {"embedding_provider": "mock", "embedding_model": "m", "embedding_version": "1",
                              "candidates_considered": 2}, "limitations": []}
    with acting(db, A):
        ex = workflows.start(db, USER, case, "historical_intelligence", llm=FakeLLM(invented))
    assert ex["attempts"][0]["error_code"] == "invalid_output"
    assert db.execute("select count(*) from iss.case_comparison where investigation_id = %s", [case]).fetchone()["count"] == 0
    with pytest.raises(ApiError), acting(db, A):
        workflows.retry(db, {"id": A, "role": "reviewer"}, ex["id"])


def test_findings_and_comparisons_list_only_the_latest_complete_run(api, db, case):
    """The lists show the scope the review gate enforces: findings from an older or incomplete run are history, not current."""
    analyse(api, case)
    current = {f["id"] for f in api(A, "GET", f"/investigations/{case}/findings").json()["items"]}
    stale = new_attempt(db, case)  # completed but is_complete = false
    db.execute("""insert into iss.finding (investigation_id, attempt_id, classification, statement, why_it_matters, next_step)
                  values (%s, %s, 'potential_risk', 'stale', 'w', 'n')""", [case, stale])
    assert {f["id"] for f in api(A, "GET", f"/investigations/{case}/findings").json()["items"]} == current
    confirm_all(db, case)  # the stale finding is confirmed too, so the gate's own scope is what decides
    assert historical(api, case).status_code == 202
    assert api(A, "GET", f"/investigations/{case}/comparisons").json()["items"]


def test_runs_record_the_tool_calls_they_made(api, db, case):
    attempt = analyse(api, case)["attempts"][0]
    tools = attempt["tool_executions"]
    assert [(t["sequence"], t["tool_name"], t["status"]) for t in tools] == \
        [(1, "evidence.retrieve", "succeeded"), (2, "evidence.compare", "succeeded")]
    assert tools[0]["input_refs"]["source_document_ids"] == attempt["input"]["source_document_ids"]
    assert sorted(tools[0]["output_refs"]["evidence_item_ids"]) == sorted(attempt["input"]["evidence_item_ids"])
    assert tools[1]["output_refs"]["findings"] == len(attempt["output"]["findings"])
    assert all(t["finished_at"] for t in tools)
    confirm_all(db, case)
    attempt = historical(api, case).json()["attempts"][0]
    names = [t["tool_name"] for t in attempt["tool_executions"]]
    assert names[0] == "cases.retrieve" and names[-1] == "cases.compare"
    retrieved = {c for t in attempt["tool_executions"] if t["tool_name"] == "cases.retrieve"
                 for c in t["output_refs"]["historical_case_ids"]}
    assert {c["historical_case_id"] for c in attempt["output"]["comparisons"]} <= retrieved


def test_a_failed_run_records_its_tool_calls_but_no_records(db, case):
    bad = {"findings": [{"classification": "confirmed_finding", "statement": "s", "why_it_matters": "w", "next_step": "n",
                         "evidence_links": []}], "limitations": []}
    with acting(db, A):
        attempt = workflows.start(db, USER, case, "evidence_analysis", llm=FakeLLM(bad))["attempts"][-1]
    assert attempt["status"] == "failed"
    assert [t["tool_name"] for t in attempt["tool_executions"]] == ["evidence.retrieve", "evidence.compare"]
