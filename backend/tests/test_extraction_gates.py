"""Extraction must be complete before analysis; reruns keep every earlier reading; a closed case can be rerun afresh."""
import psycopg
import pytest

from app.core.config import settings
from app.core.errors import ApiError
from app.services.documents import service as documents
from tests.conftest import A, REVIEWER, acting, walk

R3 = "phc02_2026-R3_report.pdf"  # seeded with one low-confidence passage


def doc_id(db, name):
    return db.execute("select id from iss.source_document where file_name = %s", [name]).fetchone()["id"]


def current(db, document_id):
    return {r["id"] for r in db.execute("""select id from iss.evidence_item e where source_document_id = %s and not exists
                                           (select 1 from iss.evidence_item n where n.supersedes_id = e.id)""", [document_id])}


def start(api, case, workflow="evidence_analysis"):
    return api(A, "POST", f"/investigations/{case}/executions", json={"workflow_name": workflow})


def test_analysis_waits_for_extraction_review_and_names_the_document(api, db, case):
    r3 = doc_id(db, R3)
    db.execute("update iss.source_document set review_status = 'unverified' where id = %s", [r3])  # undo the fixture's accept
    ext = api(A, "GET", f"/investigations/{case}/extraction").json()
    blocking = [d for d in ext["documents"] if d["state"] != "ready"]
    assert ext["status"] == "needs_review" and [d["file_name"] for d in blocking] == [R3]
    assert "low confidence" in blocking[0]["reason"] and blocking[0]["low_confidence_locations"]

    r = start(api, case)
    assert r.status_code == 409 and R3 in r.json()["error"]["message"]
    assert api(A, "GET", f"/investigations/{case}/executions").json()["items"] == []  # nothing ran

    assert api(REVIEWER, "POST", f"/documents/{r3}/extraction/accept", json={"reason": "x"}).status_code == 403
    r = api(A, "POST", f"/documents/{r3}/extraction/accept", json={"reason": "Checked the low-confidence row"})
    assert r.status_code == 200 and r.json()["state"] == "ready"
    assert db.execute("select count(*) from iss.human_decision where investigation_id = %s",
                      [case]).fetchone()["count"] == 0  # accepting a reading records no finding decision
    assert start(api, case).status_code == 202


def test_a_successful_extraction_can_be_rerun_and_unchanged_passages_are_kept(api, db, case):
    doc = next(d for d in api(A, "GET", f"/investigations/{case}/extraction").json()["documents"] if d["processing_status"] == "indexed")
    before = current(db, doc["document_id"])
    r = api(A, "POST", f"/documents/{doc['document_id']}/extraction/rerun", json={"reason": "Check the reading"})
    assert r.status_code == 202, r.text
    assert (r.json()["changed_items"], r.json()["state"]) == (0, "ready")
    assert current(db, doc["document_id"]) == before


def test_changed_extraction_keeps_old_versions_and_makes_the_analysis_stale(api, db, case, monkeypatch):
    assert start(api, case).json()["status"] == "completed"
    doc = next(d for d in api(A, "GET", f"/investigations/{case}/extraction").json()["documents"] if d["processing_status"] == "indexed")
    before = current(db, doc["document_id"])
    read = documents.reader.read
    monkeypatch.setattr(documents.reader, "read", lambda name, data: [{**p, "text": p["text"] + " (re-read)"} for p in read(name, data)])

    r = api(A, "POST", f"/documents/{doc['document_id']}/extraction/rerun", json={"reason": "New reader"}).json()
    assert r["changed_items"] >= 1 and r["superseded_items"] >= 1 and r["previous_versions"] >= 1
    assert all(api(A, "GET", f"/evidence/{i}").status_code == 200 for i in before)  # earlier readings stay on record
    assert not current(db, doc["document_id"]) & (before - {i for i in before if db.execute(
        "select extraction_method from iss.evidence_item where id = %s", [i]).fetchone()["extraction_method"] == "human"})
    assert api(A, "GET", f"/investigations/{case}/extraction").json()["analysis_is_stale"] is True

    r = start(api, case, "historical_intelligence")
    assert r.status_code == 409 and "Run evidence analysis again" in r.json()["error"]["message"]
    again = start(api, case)  # allowed again from finding review, on the new evidence
    assert again.status_code == 202 and again.json()["status"] == "completed"
    assert api(A, "GET", f"/investigations/{case}/extraction").json()["analysis_is_stale"] is False


def test_concurrent_reruns_of_one_document_are_refused(db, case):
    other = psycopg.connect(settings.require("migration_database_url"))
    try:
        target = doc_id(db, "phc02_2026-R3_checklist.xlsx")  # a row this test has not locked itself
        other.execute("select 1 from iss.source_document where id = %s for no key update", [target])  # an extraction in progress
        with pytest.raises(ApiError) as e, acting(db, A):
            documents.rerun_extraction(db, {"id": A, "role": "supervisor"}, None, target)
        assert e.value.status == 409
    finally:
        other.rollback()
        other.close()


def test_a_closed_investigation_reruns_as_a_fresh_case(api, db, case):
    assert api(A, "POST", f"/investigations/{case}/rerun", json={"reason": "x"}).status_code == 409  # not closed
    walk(db, case, "closure_review")
    db.execute("insert into iss.closure_decision (investigation_id, outcome, rationale, made_by) values (%s, 'resolved', 'r', %s)",
               [case, A])
    db.execute("update iss.investigation set status = 'closed', closed_at = now() where id = %s", [case])
    original = api(A, "GET", f"/investigations/{case}").json()

    r = api(A, "POST", f"/investigations/{case}/rerun", json={"reason": "Run again with the current models"})
    assert r.status_code == 201, r.text
    new = r.json()
    assert new["id"] != case and new["reference"] != original["reference"]
    assert (new["objective"], new["facility_id"], new["supervision_period"]) == \
        (original["objective"], original["facility_id"], original["supervision_period"])
    assert sorted(new["source_document_ids"]) == sorted(original["source_document_ids"])
    assert new["status"] == "evidence_collection"
    assert api(A, "GET", f"/investigations/{new['id']}/executions").json()["items"] == []
    assert api(A, "GET", f"/investigations/{new['id']}/findings").json()["items"] == []
    assert api(A, "GET", f"/investigations/{case}").json() == original  # the original is untouched
    assert api(REVIEWER, "POST", f"/investigations/{case}/rerun", json={"reason": "x"}).status_code == 403
