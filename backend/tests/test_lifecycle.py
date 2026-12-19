"""Approval, implementation, follow-up, verification and closure of corrective actions, on a fresh investigation."""
from datetime import date

from psycopg.types.json import Jsonb

from tests.conftest import A, B, REVIEWER
from tests.test_action_proposals import actions, draft, review
from tests.test_finding_decisions import historical, status

WHY = "Checked against the records and facility capacity."


def proposals(api, case):
    review(api, case)
    assert historical(api, case).status_code == 202
    assert draft(api, case).status_code == 202
    return actions(api, case).json()["items"]


def act(api, action, decision, user=A, modification=None, rationale=WHY):
    return api(user, "POST", f"/actions/{action['id']}/decisions",
               json={"decision": decision, "rationale": rationale, "modification": modification})


def run(api, case, workflow, user=A):
    return api(user, "POST", f"/investigations/{case}/executions", json={"workflow_name": workflow})


def follow_up_document(db, case, state="available", document_type="supervision_report"):
    facility = db.execute("select facility_id from iss.investigation where id = %s", [case]).fetchone()["facility_id"]
    doc = db.execute("""insert into iss.source_document (facility_id, document_type, supervision_period, file_name, storage_path,
                          processing_status) values (%s, %s, '2026-R4', 'later.docx', gen_random_uuid()::text, 'indexed') returning id""",
                     [facility, document_type]).fetchone()["id"]
    item = db.execute("""insert into iss.evidence_item (source_document_id, observation_type, extracted_text, location_reference,
                           extraction_status, extraction_confidence, structured, extraction_method)
                         values (%s, 'narrative_observation', %s, 'paragraph 1', 'extracted', 0.8, %s, 'test') returning id""",
                      [doc, f"Water supply was {state} during the visit.",
                       Jsonb({"topic": "water_supply", "status": state})]).fetchone()["id"]
    return str(doc), str(item)


def follow_up(api, action, doc, item, user=A):
    return api(user, "POST", f"/actions/{action['id']}/follow-up",
               json={"source_document_id": doc, "evidence_item_ids": [item], "summary": "Follow-up visit record",
                     "observed_on": date.today().isoformat()})


def test_decisions_preserve_originals_and_only_approved_work_becomes_active(api, db, case):
    first, second = proposals(api, case)
    assert act(api, first, "approve", user=REVIEWER).status_code == 403
    assert act(api, first, "approve", user=B).status_code == 404
    assert act(api, first, "approve", rationale="ok").status_code == 422
    assert act(api, first, "modify_and_approve").status_code == 422  # the edits are required
    assert api(A, "POST", f"/actions/{first['id']}/updates", json={"progress": 10, "note": "x"}).status_code == 409

    edit = {k: first[k] for k in ("proposed_action", "responsible_role", "deadline", "success_criteria", "required_verification_evidence")}
    edit["responsible_role"] = "Ward development committee"
    assert act(api, first, "modify_and_approve", modification=edit).status_code == 201
    assert status(api, case)["status"] == "action_approval"  # one proposal still open
    assert act(api, first, "approve").status_code == 409
    assert act(api, second, "reject").status_code == 201

    items = {a["id"]: a for a in actions(api, case).json()["items"]}
    original = items.pop(first["id"])
    assert original["status"] == "returned" and original["responsible_role"] == first["responsible_role"]
    revised = next(a for a in items.values() if a["supersedes_id"] == first["id"])
    assert revised["status"] == "in_progress" and not revised["is_ai_generated"]
    assert revised["responsible_role"] == "Ward development committee"
    assert [d["decision"] for d in revised["decisions"]] == ["modify_and_approve"] and revised["decisions"][0]["made_by_name"]
    assert items[second["id"]]["status"] == "rejected"
    assert status(api, case)["status"] == "action_in_progress"
    assert db.execute("""select count(*) from iss.audit_event where investigation_id = %s and action = 'human_decision.created'
                           and metadata->>'entity_type' = 'corrective_action'""", [case]).fetchone()["count"] == 2


def test_returned_proposals_are_redrafted_and_all_rejected_goes_to_closure(api, case):
    first, second = proposals(api, case)
    act(api, first, "approve")
    assert act(api, second, "return_for_revision", rationale="Name the officer who owns this.").status_code == 201
    assert status(api, case)["status"] == "action_proposal"
    assert draft(api, case).status_code == 202
    items = actions(api, case).json()["items"]
    redraft = next(a for a in items if a["supersedes_id"] == second["id"])
    assert redraft["status"] == "proposed" and "Name the officer" in redraft["rationale"] and len(items) == 3
    act(api, redraft, "reject")
    assert status(api, case)["status"] == "action_in_progress"  # the first approval still stands


def test_follow_up_verification_and_human_closure(api, db, case):
    first, second = proposals(api, case)
    act(api, first, "approve")
    assert run(api, case, "verification").status_code == 409  # not all decided
    act(api, second, "approve")

    r = api(A, "POST", f"/actions/{first['id']}/updates", json={"progress": 60, "note": "Pump part ordered."})
    assert r.status_code == 201 and r.json()["updates"][0]["recorded_by_name"] == "Demo Supervisor A"
    original = db.execute("""select s.source_document_id as d, e.id as e from iss.investigation_source s
                             join iss.evidence_item e on e.source_document_id = s.source_document_id
                             where s.investigation_id = %s limit 1""", [case]).fetchone()
    assert follow_up(api, first, str(original["d"]), str(original["e"])).status_code == 409  # old evidence is not follow-up
    doc, item = follow_up_document(db, case)
    assert follow_up(api, first, doc, item, user=REVIEWER).status_code == 403
    assert follow_up(api, first, doc, item).status_code == 201
    assert api(A, "GET", f"/actions/{first['id']}").json()["status"] == "awaiting_verification"

    r = run(api, case, "verification")
    assert r.status_code == 202 and r.json()["attempts"][-1]["status"] == "completed", r.text
    assert status(api, case)["status"] == "closure_review"  # recommended, not closed
    by_id = {a["id"]: a for a in actions(api, case).json()["items"]}
    with_evidence, without = by_id[first["id"]]["assessments"][-1], by_id[second["id"]]["assessments"][-1]
    assert without["outcome"] == "insufficient_evidence" and without["unresolved_gaps"]
    assert with_evidence["human_review_status"] == "pending"
    assert all(set(r["evidence_item_ids"]) <= {item} for r in with_evidence["criteria_results"])

    close = lambda outcome, decision="close": api(A, "POST", f"/investigations/{case}/closure",
                                                  json={"decision": decision, "outcome": outcome, "rationale": WHY})
    assert close("partially_resolved").status_code == 409  # assessments not accepted
    decide = lambda x, what, user=A: api(user, "POST", f"/assessments/{x['id']}/decisions", json={"decision": what, "rationale": WHY})
    assert decide(with_evidence, "accept", REVIEWER).status_code == 403
    for x in (with_evidence, without):
        assert decide(x, "accept").status_code == 201
    assert decide(without, "accept").status_code == 409
    assert close("resolved").status_code == 409  # one action has insufficient evidence
    assert close(None, "keep_open").json()["status"] == "action_in_progress"

    doc2, item2 = follow_up_document(db, case)
    assert follow_up(api, second, doc2, item2).status_code == 201
    assert run(api, case, "verification").status_code == 202
    latest = [a["assessments"][-1] for a in actions(api, case).json()["items"] if a["assessments"][-1]["human_review_status"] == "pending"]
    for x in latest:
        assert decide(x, "accept").status_code == 201
    outcome = "resolved" if all(x["outcome"] == "resolved" for x in latest) else "partially_resolved"
    assert close(outcome).status_code == 200
    assert status(api, case)["status"] == "closed"
    record = api(A, "GET", f"/investigations/{case}/closure").json()["items"][-1]
    assert record["made_by_name"] == "Demo Supervisor A" and record["rationale"] == WHY
    assert api(B, "GET", f"/investigations/{case}/closure").status_code == 404
