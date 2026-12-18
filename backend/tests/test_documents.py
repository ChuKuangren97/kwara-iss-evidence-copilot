import psycopg
import pytest

from scripts.seed import ROOT, sid
from tests.conftest import A, ADMIN, B, PHC, REVIEWER, acting

SOURCE = ROOT / "data/synthetic/source-documents"
NEW_FILE = "phc02_2026-R3_follow-up.pdf"  # held back from seeding (S8), so it can be uploaded


def upload(api, user=A, name=NEW_FILE, data=None, facility=PHC[2], **form):
    data = (SOURCE / name).read_bytes() if data is None else data
    fields = {"facility_id": str(facility), "document_type": "follow_up_record", "supervision_period": "2026-R3",
              "is_synthetic": "true", **form}
    return api(user, "POST", "/documents", files={"file": (name, data)}, data=fields)


def test_upload_extracts_located_embedded_evidence(api, db):
    r = upload(api)
    assert r.status_code == 202, r.text
    doc = r.json()
    assert doc["processing_status"] == "indexed" and doc["uploaded_by"] == str(A) and len(doc["content_hash"]) == 64
    items = api(A, "GET", f"/evidence?source_document_id={doc['id']}").json()["items"]
    assert [i["location_reference"] for i in sorted(items, key=lambda i: i["location_reference"])] == \
        ["page 1, paragraph 3", "page 1, paragraph 4"]
    assert all(i["embedding_provider"] == "mock" and i["extraction_method"] == "pdf-reader+rules-v1" for i in items)
    path = db.execute("select storage_path from iss.source_document where id = %s", [doc["id"]]).fetchone()["storage_path"]
    assert path.startswith(f"{PHC[2]}/{doc['id']}/")
    content = api(A, "GET", f"/documents/{doc['id']}/content")
    assert content.status_code == 200 and content.content == (SOURCE / NEW_FILE).read_bytes()


def test_upload_rules(api):
    assert upload(api, user=REVIEWER).status_code == 403
    assert upload(api, user=B).status_code == 404  # PHC 02 out of scope, not disclosed
    assert upload(api, user=ADMIN).status_code == 403
    assert upload(api, data=b"hello", name="notes.txt").json()["error"]["code"] == "unsupported_file"
    assert upload(api, data=b"%PDF" + b"0" * (10 * 1024 * 1024)).json()["error"]["code"] == "unsupported_file"
    assert upload(api, is_synthetic="false").status_code == 422
    assert upload(api, supervision_period="R3").status_code == 422
    seeded = "phc02_2026-R3_report.pdf"  # already ingested for PHC 02: same bytes are a duplicate
    assert upload(api, name=seeded).json()["error"]["code"] == "conflict"


def test_documents_and_evidence_follow_facility_scope(api):
    seeded = sid("phc04-2026-r1-report")
    assert api(B, "GET", f"/documents/{seeded}").status_code == 200
    for url in (f"/documents/{seeded}", f"/documents/{seeded}/content"):
        assert api(A, "GET", url).status_code == 404
    a_items = api(A, "GET", "/evidence?limit=100").json()["items"]
    assert a_items and not any(i["source_document_id"] == str(seeded) for i in a_items)
    found = api(A, "GET", "/evidence?q=unreliable").json()["items"]
    assert len(found) == 1 and "remains unreliable" in found[0]["extracted_text"]
    assert api(A, "GET", "/evidence?q=%25").json()["items"] == []  # wildcards are literal


def test_evidence_review_keeps_the_original(api, db):
    item = api(A, "GET", "/evidence?q=unreliable").json()["items"][0]
    url = f"/evidence/{item['id']}/review"
    assert api(REVIEWER, "POST", url, json={"decision": "verify", "rationale": "Checked"}).status_code == 403
    assert api(A, "POST", url, json={"decision": "correct", "rationale": "Typo"}).status_code == 422
    new = api(A, "POST", url, json={"decision": "correct", "corrected_text": "Staff report the water supply is unreliable.",
                                     "rationale": "Clarified"}).json()
    assert new["supersedes_id"] == item["id"] and new["human_review_status"] == "edited_needs_confirmation"
    assert new["structured"]["status"] == "unreliable" and new["embedding_provider"] == "mock"
    assert api(A, "GET", f"/evidence/{item['id']}").json()["extracted_text"] == item["extracted_text"]
    assert api(A, "POST", url, json={"decision": "flag", "rationale": "x"}).status_code == 409  # superseded
    flagged = api(A, "POST", f"/evidence/{new['id']}/review", json={"decision": "flag", "rationale": "Unclear"}).json()
    assert flagged["human_review_status"] == "flagged"
    audits = db.execute("select metadata->>'decision' d from iss.audit_event where action = 'evidence_item.reviewed' "
                        "and entity_id in (%s, %s) order by occurred_at", [item["id"], new["id"]]).fetchall()
    assert [a["d"] for a in audits] == ["correct", "flag"]


def object_insert(db, user, facility):
    with acting(db, user):
        db.execute("insert into storage.objects (bucket_id, name) values ('source-documents', %s)", [f"{facility}/doc/file.pdf"])


def test_storage_policies_scope_objects_by_facility(db):
    """Supabase Storage applies these policies with the caller's own token."""
    object_insert(db, A, PHC[2])
    for user, facility in ((A, PHC[4]), (REVIEWER, PHC[2]), (A, "not-a-uuid")):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            object_insert(db, user, facility)
    object_insert(db, B, PHC[4])
    q = "select name from storage.objects where bucket_id = 'source-documents' and name like '%%/doc/file.pdf'"
    with acting(db, A):
        assert [r["name"] for r in db.execute(q)] == [f"{PHC[2]}/doc/file.pdf"]
    with acting(db, B):
        assert [r["name"] for r in db.execute(q)] == [f"{PHC[4]}/doc/file.pdf"]
    with acting(db, A):  # no update or delete policy: users cannot replace or remove stored documents
        assert db.execute("update storage.objects set name = name || 'x' where bucket_id = 'source-documents'").rowcount == 0
    with pytest.raises(psycopg.errors.InsufficientPrivilege), acting(db, A):  # Supabase also blocks direct deletes
        db.execute("delete from storage.objects where bucket_id = 'source-documents'")
