"""Row-level security, exercised as each demo user. Supervisor A: LGA North (PHC 01, 02). Supervisor B: LGA Central
and South (PHC 03, 04, 05). Reviewer: PHC 02 only. Admin: everything."""
import psycopg
import pytest

from tests.conftest import (A, ADMIN, B, HC_RECORDS, HC_WATER, PHC, REVIEWER, S7, acting, new_investigation,
                            new_user)


def visible(db, user, sql, args=()):
    with acting(db, user):
        return db.execute(sql, args).fetchall()


def names(db, user):
    return {r["name"] for r in visible(db, user, "select name from iss.facility")}


def test_facility_scope_per_user(db):
    assert names(db, A) == {"Demo PHC 01", "Demo PHC 02"}
    assert names(db, B) == {"Demo PHC 03", "Demo PHC 04", "Demo PHC 05"}
    assert names(db, REVIEWER) == {"Demo PHC 02"}
    assert names(db, ADMIN) == {f"Demo PHC 0{n}" for n in range(1, 6)}
    assert names(db, new_user(db, "supervisor")) == set()


def test_facility_scope_by_single_facility_assignment(db):
    user = new_user(db, "supervisor", facility=PHC[4])
    assert names(db, user) == {"Demo PHC 04"}
    assert {r["name"] for r in visible(db, user, "select name from iss.lga")} == {"Demo LGA Central"}


def test_investigations_and_their_records_follow_facility_scope(db):
    for user, seen in ((A, True), (REVIEWER, True), (ADMIN, True), (B, False)):
        assert bool(visible(db, user, "select id from iss.investigation where id = %s", [S7])) is seen
        assert bool(visible(db, user, "select 1 from iss.investigation_source where investigation_id = %s", [S7])) is seen
        assert bool(visible(db, user, "select 1 from iss.audit_event where investigation_id = %s", [S7])) is seen


def test_source_documents_follow_facility_scope(db):
    docs = {r["file_name"] for r in visible(db, A, "select file_name from iss.source_document")}
    assert docs and all(name.startswith("phc02") for name in docs)
    assert all(not r["file_name"].startswith("phc02")
               for r in visible(db, B, "select file_name from iss.source_document"))


def test_out_of_scope_and_wrong_role_writes_are_refused(db):
    lga = db.execute("select lga_id from iss.facility where id = %s", [PHC[4]]).fetchone()["lga_id"]
    for user, facility, lga_id in ((A, PHC[4], lga), (REVIEWER, PHC[2], None)):
        lga_id = lga_id or db.execute("select lga_id from iss.facility where id = %s", [facility]).fetchone()["lga_id"]
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with acting(db, user):
                db.execute("insert into iss.investigation (facility_id, lga_id, objective, supervision_period, created_by) "
                           "values (%s, %s, 'x', '2026-R1', %s)", [facility, lga_id, user])
    # B cannot change A's investigation: the update silently matches no visible row.
    with acting(db, B):
        assert db.execute("update iss.investigation set objective = 'hijack' where id = %s", [S7]).rowcount == 0


def test_append_only_tables_have_no_write_privilege(db):
    for sql in ("update iss.human_decision set rationale = 'x'", "delete from iss.closure_decision",
                "insert into iss.audit_event (actor_type, action, entity_type, entity_id) values ('system','x','x',gen_random_uuid())"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with acting(db, ADMIN):
                db.execute(sql)


def test_shared_summary_crosses_scope_but_the_original_does_not(db):
    # A has no scope over PHC 04 or 05, yet sees both shared, de-identified summaries...
    refs = {r["reference"] for r in visible(db, A, "select reference from iss.historical_case_summary")}
    assert refs == {"HC-2026-0001", "HC-2026-0002"}
    # ...but not the identifiable originals or their sources.
    assert visible(db, A, "select 1 from iss.historical_case where id in (%s, %s)", [HC_WATER, HC_RECORDS]) == []
    assert visible(db, A, "select 1 from iss.historical_case_source where historical_case_id = %s", [HC_WATER]) == []
    # B is in scope for PHC 04 and sees the original.
    assert visible(db, B, "select title from iss.historical_case where id = %s", [HC_WATER])


def test_draft_and_withdrawn_summaries_stay_in_scope(db):
    for status in ("draft", "withdrawn"):
        db.execute("update iss.historical_case_summary set sharing_status = %s where historical_case_id = %s", [status, HC_WATER])
        q = "select 1 from iss.historical_case_summary where historical_case_id = %s"
        assert visible(db, A, q, [HC_WATER]) == []
        assert visible(db, B, q, [HC_WATER])
        assert visible(db, ADMIN, q, [HC_WATER])


def test_user_without_scope_sees_no_shared_summary(db):
    assert visible(db, new_user(db, "reviewer"), "select 1 from iss.historical_case_summary") == []


def test_users_see_only_their_own_account_and_scopes(db):
    assert {r["id"] for r in visible(db, A, "select id from iss.app_user")} == {A}
    assert {r["user_id"] for r in visible(db, A, "select user_id from iss.user_scope")} == {A}
    assert len(visible(db, ADMIN, "select id from iss.app_user")) >= 4


def test_execution_history_follows_investigation_scope(db):
    from tests.conftest import new_attempt
    attempt = new_attempt(db, new_investigation(db))
    assert visible(db, A, "select 1 from iss.execution_attempt where id = %s", [attempt])
    assert visible(db, B, "select 1 from iss.execution_attempt where id = %s", [attempt]) == []


def test_anon_cannot_read_the_schema(db):
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with db.transaction():
            db.execute("set local role anon")
            db.execute("select * from iss.facility")
    db.execute("reset role")


def test_production_path_app_role_through_pooler(owner):
    """The API's own path: log in as iss_app, switch to the caller, read under RLS."""
    from psycopg.rows import dict_row

    from app.core.config import settings
    from app.core.db import act_as
    with psycopg.connect(settings.require("database_url"), row_factory=dict_row) as conn:
        with pytest.raises(psycopg.errors.InsufficientPrivilege), conn.transaction():
            conn.execute("select 1 from iss.facility")  # before switching: no access at all
        with conn.transaction(force_rollback=True):
            act_as(conn, A)
            assert {r["name"] for r in conn.execute("select name from iss.facility")} == {"Demo PHC 01", "Demo PHC 02"}
