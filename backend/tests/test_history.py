from tests.conftest import A, ADMIN, B, HC_WATER

IDENTIFYING = {"facility_id", "lga_id", "title", "source_document_ids", "name"}


def test_summaries_are_de_identified_and_shared(api):
    items = api(A, "GET", "/historical-cases").json()["items"]
    assert {i["reference"] for i in items} == {"HC-2026-0001", "HC-2026-0002"}
    for item in items:
        assert not IDENTIFYING & set(item)
        assert "Demo PHC" not in str(item) and "Demo LGA" not in str(item)
    assert api(A, "GET", "/historical-cases?issue_category=water_supply").json()["items"][0]["id"] == str(HC_WATER)


def test_original_is_restricted_and_audited(api, db):
    assert api(A, "GET", f"/historical-cases/{HC_WATER}/source").status_code == 404
    r = api(B, "GET", f"/historical-cases/{HC_WATER}/source")
    assert r.status_code == 200 and len(r.json()["source_document_ids"]) == 2
    events = db.execute("select actor_id from iss.audit_event where action = 'historical_case.original_viewed' "
                        "and entity_id = %s", [HC_WATER]).fetchall()
    assert events == [{"actor_id": B}]
    # Access events about originals are visible to administrators only.
    assert api(B, "GET", f"/historical-cases/{HC_WATER}/source").status_code == 200
    assert api(ADMIN, "GET", f"/historical-cases/{HC_WATER}/source").status_code == 200
