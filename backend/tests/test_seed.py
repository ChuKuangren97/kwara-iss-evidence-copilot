from scripts.seed import load, seed, sid
from tests.conftest import S7

TABLES = ["lga", "facility", "app_user", "user_scope", "source_document", "historical_case", "historical_case_source",
          "historical_case_summary", "investigation", "investigation_source", "audit_event"]


def snapshot(db):
    return {t: db.execute(f"select count(*) from iss.{t}").fetchone()["count"] for t in TABLES}


def test_seed_is_reproducible(db):
    before = snapshot(db)
    seed(db)
    seed(db)
    assert snapshot(db) == before


def test_seed_matches_specification(db):
    data, docs = load()
    assert len(data["facilities"]) == 5 and len(data["lgas"]) == 3
    assert {s for d in docs for s in d["scenarios"]} | {"S7"} == {f"S{n}" for n in range(1, 9)}
    assert db.execute("select bool_and(is_synthetic) from iss.facility").fetchone()["bool_and"]
    assert db.execute("select bool_and(is_synthetic) from iss.source_document").fetchone()["bool_and"]
    held_back = [d for d in docs if not d["seeded"]]
    assert [d["scenarios"] for d in held_back] == [["S8"]]
    assert not db.execute("select 1 from iss.source_document where id = %s", [sid(held_back[0]["key"])]).fetchone()
    # S7 is the shared demo case: its status moves whenever someone runs a workflow, so only its seeded identity is checked.
    inv = db.execute("select reference, objective from iss.investigation where id = %s", [S7]).fetchone()
    assert inv["reference"] == "INV-2026-S007" and inv["objective"]
    assert db.execute("select count(*) from iss.investigation_source where investigation_id = %s", [S7]).fetchone()["count"] > 0
