"""Corrective action proposals: drafted only from confirmed findings after historical comparison, never approved."""
from datetime import date

from app.services.investigations import workflows
from tests.conftest import A, B, REVIEWER, acting
from tests.test_finding_decisions import analyse, decide, historical, status
from tests.test_workflows import FakeLLM


def draft(api, case, user=A):
    return api(user, "POST", f"/investigations/{case}/executions", json={"workflow_name": "corrective_action"})


def actions(api, case, user=A):
    return api(user, "GET", f"/investigations/{case}/actions")


def review(api, case):
    """Confirm the first two findings and reject the rest."""
    found = analyse(api, case)
    for n, f in enumerate(found):
        assert decide(api, case, f, "confirm" if n < 2 else "reject").status_code == 201
    return found


def test_drafting_waits_for_review_and_historical_comparison(api, case):
    found = analyse(api, case)
    assert draft(api, case).status_code == 409  # finding review is open
    for f in found:
        decide(api, case, f, "confirm")
    assert draft(api, case).status_code == 409  # no historical comparison yet
    assert actions(api, case).json()["items"] == []


def test_proposals_are_traceable_audited_and_not_approved(api, db, case):
    found = review(api, case)
    assert historical(api, case).status_code == 202
    comparisons = {c["id"]: c for c in api(A, "GET", f"/investigations/{case}/comparisons").json()["items"]}
    r = draft(api, case)
    assert r.status_code == 202, r.text
    attempt = r.json()["attempts"][-1]
    assert (attempt["status"], attempt["provider"], attempt["model"]) == ("completed", "mock", "drafts-v1")
    assert [t["tool_name"] for t in attempt["tool_executions"]] == ["evidence.retrieve", "actions.draft"]

    items = actions(api, case).json()["items"]
    confirmed = {f["id"]: f for f in found[:2]}
    assert sorted(a["finding_id"] for a in items) == sorted(confirmed)  # rejected findings get nothing
    for a in items:
        assert a["status"] == "proposed" and a["is_ai_generated"] and a["provider"] == "mock"
        assert a["responsible_role"] and a["rationale"] and a["required_verification_evidence"] and a["success_criteria"]
        assert date.fromisoformat(a["deadline"]) > date.today()
        links = {l["id"] for l in confirmed[a["finding_id"]]["evidence_links"]}
        assert a["evidence_link_ids"] and set(a["evidence_link_ids"]) <= links
        assert all(comparisons[c]["finding_id"] == a["finding_id"] for c in a["comparison_ids"])
        assert api(A, "GET", f"/actions/{a['id']}").json() == a
    assert status(api, case)["status"] == "action_approval"
    assert db.execute("select count(*) from iss.human_decision where investigation_id = %s and entity_type = 'corrective_action'",
                      [case]).fetchone()["count"] == 0
    assert db.execute("select count(*) from iss.audit_event where investigation_id = %s and action = 'corrective_action.created'",
                      [case]).fetchone()["count"] == len(items)
    assert draft(api, case).status_code == 409  # drafted once; no duplicates
    assert api(REVIEWER, "GET", f"/actions/{items[0]['id']}").status_code == 200
    assert api(B, "GET", f"/actions/{items[0]['id']}").status_code == 404
    assert actions(api, case, B).status_code == 404


def test_only_a_supervisor_in_scope_may_draft(api, case):
    review(api, case)
    assert historical(api, case).status_code == 202
    assert draft(api, case, REVIEWER).status_code == 403
    assert draft(api, case, B).status_code == 404
    assert status(api, case)["status"] == "historical_review"


def test_a_model_draft_citing_invented_records_is_rejected_whole(api, db, case):
    found = review(api, case)
    assert historical(api, case).status_code == 202
    nowhere = "00000000-0000-4000-8000-000000000000"
    invented = {"actions": [{"finding_id": found[0]["id"], "proposed_action": "a", "responsible_role": "r", "deadline": "2099-01-01",
                             "success_criteria": [{"id": "c1", "text": "t"}], "required_verification_evidence": "e", "rationale": "why",
                             "evidence_link_ids": [nowhere], "informed_by_comparison_ids": []}], "limitations": []}
    with acting(db, A):
        ex = workflows.start(db, {"id": A, "role": "supervisor"}, case, "corrective_action", llm=FakeLLM(invented))
    attempt = ex["attempts"][-1]
    assert (attempt["status"], attempt["error_code"]) == ("failed", "invalid_output")
    assert actions(api, case).json()["items"] == []
    assert status(api, case)["status"] == "action_proposal"  # the failed run can be retried
