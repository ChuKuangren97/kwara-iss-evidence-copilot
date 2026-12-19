"""Human finding review: confirm, reject and request more evidence, each an append-only decision with a reason.

Every test uses the `case` fixture: a fresh investigation over S7's records, never the shared S7 itself."""
import psycopg
import pytest

from tests.conftest import A, B, REVIEWER, walk

REASON = "Checked against the source passages."


def analyse(api, case):
    r = api(A, "POST", f"/investigations/{case}/executions", json={"workflow_name": "evidence_analysis"})
    assert r.status_code == 202, r.text
    return api(A, "GET", f"/investigations/{case}/findings").json()["items"]


def decide(api, case, finding, decision, rationale=REASON, user=A):
    return api(user, "POST", f"/findings/{finding['id']}/decisions", json={"decision": decision, "rationale": rationale})


def ok(r):
    assert r.status_code == 201, r.text
    return r.json()


def get(api, finding):
    return api(A, "GET", f"/findings/{finding['id']}").json()


def later_run(db, investigation_id):
    """A complete analysis run that finished after everything else, so it is the current one."""
    eid = db.execute("insert into iss.workflow_execution (investigation_id, workflow_name, requested_by) "
                     "values (%s, 'evidence_analysis', %s) returning id", [investigation_id, A]).fetchone()["id"]
    return db.execute("""insert into iss.execution_attempt (execution_id, attempt_number, status, is_complete, input, provider,
                         model, prompt_version, finished_at) values (%s, 1, 'completed', true, '{}', 'mock', 'mock', 'v1',
                         clock_timestamp() + interval '1 minute') returning id""", [eid]).fetchone()["id"]


def status(api, case):
    return api(A, "GET", f"/investigations/{case}").json()


def historical(api, case):
    return api(A, "POST", f"/investigations/{case}/executions", json={"workflow_name": "historical_intelligence"})


def test_each_decision_is_recorded_with_its_reviewer_reason_and_audit_event(api, db, case):
    f = analyse(api, case)
    for finding, decision, after in ((f[0], "confirm", "confirmed"), (f[1], "reject", "rejected"),
                                     (f[2], "request_more_evidence", "more_evidence_requested")):
        made = ok(decide(api, case, finding, decision, f"Reason for {decision}: checked the linked records."))
        assert made["decision"] == decision and made["made_by"] == str(A) and made["made_by_name"] == "Demo Supervisor A"
        assert made["entity_type"] == "finding" and made["entity_id"] == finding["id"] and made["investigation_id"] == str(case)
        assert made["rationale"] == f"Reason for {decision}: checked the linked records." and made["decided_at"]
        body = get(api, finding)
        assert body["human_review_status"] == after and body["decisions"] == [made]

    listed = {x["id"]: x for x in api(A, "GET", f"/investigations/{case}/findings").json()["items"]}
    assert [listed[x["id"]]["human_review_status"] for x in f] == ["confirmed", "rejected", "more_evidence_requested", "pending"]
    events = db.execute("""select metadata from iss.audit_event where investigation_id = %s and action = 'human_decision.created'
                           order by occurred_at""", [case]).fetchall()
    assert [(e["metadata"]["entity_id"], e["metadata"]["decision"]) for e in events] == \
        [(f[0]["id"], "confirm"), (f[1]["id"], "reject"), (f[2]["id"], "request_more_evidence")]
    assert status(api, case)["status"] == "finding_review"  # one finding is still pending


def test_a_reason_is_required_and_requests_are_validated(api, case):
    f = analyse(api, case)
    for body in ({"decision": "confirm"}, {"decision": "confirm", "rationale": "   "}, {"decision": "confirm", "rationale": "ok"},
                 {"decision": "approve", "rationale": REASON}, {"decision": "confirm", "rationale": REASON, "extra": 1}):
        r = api(A, "POST", f"/findings/{f[0]['id']}/decisions", json=body)
        assert r.status_code == 422, body
    assert get(api, f[0])["human_review_status"] == "pending"


def test_scope_and_roles(api, case):
    f = analyse(api, case)
    assert decide(api, case, f[0], "confirm", user=B).status_code == 404  # outside B's LGAs: the case is invisible
    assert decide(api, case, f[0], "confirm", user=REVIEWER).status_code == 403
    assert decide(api, case, f[0], "reject", user=REVIEWER).status_code == 403
    assert ok(decide(api, case, f[0], "request_more_evidence", user=REVIEWER))["made_by"] == str(REVIEWER)  # reviewers may ask


def test_a_finding_must_exist_and_belong_to_the_latest_run(api, db, case):
    f = analyse(api, case)
    assert api(A, "POST", "/findings/00000000-0000-0000-0000-000000000000/decisions",
               json={"decision": "confirm", "rationale": REASON}).status_code == 404
    later_run(db, case)  # these findings are now history
    r = decide(api, case, f[0], "confirm")
    assert r.status_code == 409 and r.json()["error"]["code"] == "invalid_transition"


def test_decided_findings_cannot_be_decided_again_and_duplicates_are_refused(api, case):
    f = analyse(api, case)
    ok(decide(api, case, f[0], "confirm"))
    for again in ("confirm", "reject", "request_more_evidence"):
        r = decide(api, case, f[0], again)
        assert r.status_code == 409 and r.json()["error"]["code"] == "invalid_transition", again
    ok(decide(api, case, f[1], "request_more_evidence"))
    r = decide(api, case, f[1], "request_more_evidence")
    assert r.status_code == 409 and r.json()["error"]["code"] == "conflict"


def test_history_is_kept_when_an_evidence_request_is_later_resolved(api, db, case):
    f = analyse(api, case)
    decide(api, case, f[2], "request_more_evidence", "The repair invoice is not in the linked records.")
    ok(decide(api, case, f[2], "confirm", "Invoice located in the facility file and checked."))
    assert [d["decision"] for d in get(api, f[2])["decisions"]] == ["request_more_evidence", "confirm"]
    first = db.execute("select id from iss.human_decision where entity_id = %s order by decided_at limit 1", [f[2]["id"]]).fetchone()
    with pytest.raises(psycopg.Error):
        with db.transaction():
            db.execute("update iss.human_decision set rationale = 'rewritten' where id = %s", [first["id"]])


def test_decisions_are_only_accepted_during_finding_review(api, case):
    f = analyse(api, case)
    assert api(A, "POST", f"/investigations/{case}/pause", json={"reason": "Waiting for the LGA team"}).status_code == 200
    r = decide(api, case, f[0], "confirm")
    assert r.status_code == 409 and r.json()["error"]["code"] == "invalid_transition"


def test_historical_comparison_waits_for_review_then_unlocks(api, case):
    f = analyse(api, case)
    decide(api, case, f[0], "confirm")
    decide(api, case, f[1], "request_more_evidence")
    assert historical(api, case).json()["error"]["code"] == "gate_not_satisfied"  # one requested, two pending
    decide(api, case, f[1], "reject", "The newer round supersedes this record.")
    decide(api, case, f[2], "reject")
    assert historical(api, case).json()["error"]["code"] == "gate_not_satisfied"  # f[3] still pending
    decide(api, case, f[3], "confirm")
    assert status(api, case)["status"] == "finding_review"
    r = historical(api, case)
    assert r.status_code == 202, r.text
    assert status(api, case)["status"] == "historical_review"


def test_review_ending_with_evidence_requests_returns_the_case_to_evidence_collection(api, db, case):
    f = analyse(api, case)
    decide(api, case, f[0], "confirm")
    decide(api, case, f[1], "reject")
    decide(api, case, f[2], "request_more_evidence", "No dated repair record was linked.")
    assert status(api, case)["status"] == "finding_review"
    decide(api, case, f[3], "confirm")
    inv = status(api, case)
    assert inv["status"] == "evidence_collection" and "1 finding" in inv["status_reason"]
    assert historical(api, case).status_code == 409
    rerun = analyse(api, case)  # the next run produces new findings to review; earlier decisions stay as history
    assert {x["id"] for x in rerun}.isdisjoint({x["id"] for x in f})
    assert all(x["human_review_status"] == "pending" and x["decisions"] == [] for x in rerun)
    assert get(api, f[2])["decisions"][0]["decision"] == "request_more_evidence"


def test_rejecting_every_finding_moves_the_case_to_closure_review(api, case):
    for finding in analyse(api, case):
        decide(api, case, finding, "reject")
    assert status(api, case)["status"] == "closure_review"


def test_confirming_a_hypothesis_needs_supporting_evidence_and_promotes_it(api, db, case):
    walk(db, case, "finding_review")
    attempt = later_run(db, case)
    hypothesis = db.execute("""insert into iss.finding (investigation_id, attempt_id, classification, statement, why_it_matters,
                               next_step) values (%s, %s, 'ai_hypothesis', 'Pump may have failed again', 'w', 'n') returning id""",
                            [case, attempt]).fetchone()
    r = decide(api, case, hypothesis, "confirm")
    assert r.status_code == 409 and r.json()["error"]["code"] == "gate_not_satisfied"
    item = db.execute("""select e.id from iss.evidence_item e join iss.investigation_source s on s.source_document_id = e.source_document_id
                         where s.investigation_id = %s limit 1""", [case]).fetchone()
    db.execute("insert into iss.evidence_link (finding_id, role, rationale, evidence_item_id) values (%s, 'supports', 'r', %s)",
               [hypothesis["id"], item["id"]])
    ok(decide(api, case, hypothesis, "confirm"))
    after = get(api, hypothesis)
    assert after["classification"] == "confirmed_finding" and after["human_review_status"] == "confirmed"
