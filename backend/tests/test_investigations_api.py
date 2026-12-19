import re

from tests.conftest import (A, ADMIN, B, PHC, REVIEWER, S7, new_action, new_assessment, new_attempt, new_investigation, walk)
from scripts.seed import sid

NEW = {"facility_id": str(PHC[2]), "objective": "Check vaccine cold chain records", "supervision_period": "2026-R3"}


def create(api, user=A, **body):
    return api(user, "POST", "/investigations", json={**NEW, **body})


def test_create_and_retrieve(api, db):
    r = create(api)
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["status"] == "initiated" and inv["paused_from_status"] is None and inv["created_by"] == str(A)
    assert re.fullmatch(r"INV-\d{4}-\d{4}", inv["reference"])
    assert api(A, "GET", f"/investigations/{inv['id']}").json() == inv
    events = db.execute("select action, actor_id from iss.audit_event where investigation_id = %s", [inv["id"]]).fetchall()
    assert events == [{"action": "investigation.created", "actor_id": A}]


def test_create_validation_and_permissions(api):
    assert create(api, supervision_period="2026-3").status_code == 422
    assert create(api, objective="  ").status_code == 422
    assert create(api, unexpected="x").status_code == 422
    assert create(api, user=REVIEWER).status_code == 403
    assert create(api, user=B).status_code == 404  # PHC 02 is outside B's scope: not disclosed
    assert create(api, user=ADMIN).status_code == 403


def test_list_and_get_are_scoped(api):
    assert str(S7) in {i["id"] for i in api(A, "GET", "/investigations").json()["items"]}
    assert str(S7) not in {i["id"] for i in api(B, "GET", "/investigations").json()["items"]}
    assert api(B, "GET", f"/investigations/{S7}").status_code == 404
    assert api(REVIEWER, "GET", f"/investigations/{S7}").status_code == 200


def test_pagination(api):
    for _ in range(3):
        create(api)
    first = api(A, "GET", "/investigations?limit=2").json()
    second = api(A, "GET", f"/investigations?limit=2&cursor={first['next_cursor']}").json()
    assert len(first["items"]) == 2 and first["next_cursor"]
    assert not {i["id"] for i in first["items"]} & {i["id"] for i in second["items"]}


def test_update_objective(api):
    inv = create(api).json()
    r = api(A, "PATCH", f"/investigations/{inv['id']}", json={"objective": "Revised objective"})
    assert r.status_code == 200 and r.json()["objective"] == "Revised objective"
    assert api(A, "PATCH", f"/investigations/{inv['id']}", json={"status": "closed"}).status_code == 422


def test_link_sources_moves_to_evidence_collection(api):
    inv = create(api).json()
    doc = sid("phc02-2026-r3-report")
    r = api(A, "POST", f"/investigations/{inv['id']}/sources", json={"source_document_ids": [str(doc)], "link_reason": "R3 report"})
    assert r.status_code == 200 and r.json()["status"] == "evidence_collection"
    assert r.json()["source_document_ids"] == [str(doc)]
    assert [(s["source_document_id"], s["link_reason"]) for s in r.json()["sources"]] == [(str(doc), "R3 report")]
    other = sid("phc04-2026-r1-report")  # another facility's document
    assert api(A, "POST", f"/investigations/{inv['id']}/sources",
               json={"source_document_ids": [str(other)], "link_reason": "x"}).status_code == 404


def test_pause_resume_restores_previous_status(api, db):
    inv = new_investigation(db)
    walk(db, inv, "finding_review")
    r = api(A, "POST", f"/investigations/{inv}/pause", json={"reason": "Awaiting site visit"})
    assert r.json() | {} and (r.json()["status"], r.json()["paused_from_status"], r.json()["status_reason"]) == \
        ("paused", "finding_review", "Awaiting site visit")
    assert api(A, "POST", f"/investigations/{inv}/pause", json={"reason": "again"}).status_code == 409
    assert api(A, "PATCH", f"/investigations/{inv}", json={"objective": "x"}).status_code == 200  # metadata still editable
    r = api(A, "POST", f"/investigations/{inv}/resume", json={"reason": "Visit done"})
    assert (r.json()["status"], r.json()["paused_from_status"]) == ("finding_review", None)
    assert api(A, "POST", f"/investigations/{inv}/resume", json={"reason": "again"}).status_code == 409


def test_pause_cancels_running_attempts_and_keeps_them(api, db):
    inv = new_investigation(db)
    attempt = new_attempt(db, inv, status="running")
    api(A, "POST", f"/investigations/{inv}/pause", json={"reason": "Stop"})
    row = db.execute("select status, finished_at from iss.execution_attempt where id = %s", [attempt]).fetchone()
    assert row["status"] == "cancelled" and row["finished_at"]


def test_cancel_is_terminal(api):
    inv = create(api).json()
    r = api(A, "POST", f"/investigations/{inv['id']}/cancel", json={"reason": "Duplicate"})
    assert r.json()["status"] == "cancelled"
    for action in ("pause", "resume", "cancel"):
        assert api(A, "POST", f"/investigations/{inv['id']}/{action}", json={"reason": "x"}).status_code == 409
    assert api(A, "PATCH", f"/investigations/{inv['id']}", json={"objective": "x"}).status_code == 409


def test_lifecycle_needs_supervisor_and_reason(api):
    inv = create(api).json()
    assert api(REVIEWER, "POST", f"/investigations/{inv['id']}/pause", json={"reason": "x"}).status_code == 403
    assert api(B, "POST", f"/investigations/{inv['id']}/pause", json={"reason": "x"}).status_code == 404
    assert api(A, "POST", f"/investigations/{inv['id']}/pause", json={"reason": ""}).status_code == 422


def close(api, inv, outcome, decision="close"):
    return api(A, "POST", f"/investigations/{inv}/closure", json={"decision": decision, "outcome": outcome, "rationale": "Reviewed"})


def test_closure_only_from_closure_review(api, db):
    inv = new_investigation(db)
    assert close(api, inv, "no_action_required").status_code == 409


def test_closure_gates(api, db):
    inv = new_investigation(db)
    walk(db, inv, "closure_review")
    action = new_action(db, inv)
    assert close(api, inv, "no_action_required").json()["error"]["code"] == "gate_not_satisfied"
    assert close(api, inv, "resolved").status_code == 409  # no accepted assessment yet
    new_assessment(db, action, "partially_resolved")
    assert close(api, inv, "resolved").status_code == 409
    r = close(api, inv, "partially_resolved")
    assert r.status_code == 200 and r.json()["status"] == "closed" and r.json()["closed_at"]
    decision = db.execute("select outcome, made_by from iss.closure_decision where investigation_id = %s", [inv]).fetchone()
    assert decision == {"outcome": "partially_resolved", "made_by": A}


def test_closure_without_actions_and_keep_open(api, db):
    inv = new_investigation(db)
    walk(db, inv, "closure_review")
    assert close(api, inv, None, decision="keep_open").json()["status"] == "action_in_progress"
    inv2 = new_investigation(db)
    walk(db, inv2, "closure_review")
    assert close(api, inv2, None).status_code == 422
    assert close(api, inv2, "no_action_required").json()["status"] == "closed"


def test_timeline_records_every_change(api, db):
    inv = create(api).json()["id"]
    api(A, "POST", f"/investigations/{inv}/sources",
        json={"source_document_ids": [str(sid("phc02-2026-r1-report"))], "link_reason": "R1"})
    api(A, "POST", f"/investigations/{inv}/pause", json={"reason": "Wait"})
    api(A, "POST", f"/investigations/{inv}/resume", json={"reason": "Go"})
    items = api(A, "GET", f"/investigations/{inv}/timeline").json()["items"]
    assert [e["action"] for e in items] == ["investigation.created", "investigation_source.created",
                                            "investigation.status_changed", "investigation.status_changed",
                                            "investigation.status_changed"]
    assert items[3]["metadata"] == {"from": "evidence_collection", "to": "paused", "reason": "Wait"}
    assert all(e["actor_id"] == str(A) for e in items)
    assert api(B, "GET", f"/investigations/{inv}/timeline").status_code == 404


def test_facilities_carry_their_lga_name(api):
    rows = api(A, "GET", "/facilities").json()["items"]
    assert sorted((f["name"], f["lga_name"]) for f in rows) == [("Demo PHC 01", "Demo LGA North"), ("Demo PHC 02", "Demo LGA North")]
