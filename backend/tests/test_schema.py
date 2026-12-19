import psycopg
import pytest

from tests.conftest import A, PHC, S7, new_attempt, new_investigation, walk

TABLES = {"lga", "facility", "app_user", "user_scope", "source_document", "evidence_item", "investigation",
          "investigation_source", "workflow_execution", "execution_attempt", "tool_execution", "finding", "evidence_link",
          "historical_case", "historical_case_source", "historical_case_summary", "case_comparison", "corrective_action", "action_update",
          "follow_up_evidence", "verification_assessment", "human_decision", "closure_decision", "audit_event",
          "schema_migrations"}


def test_migrations_recorded_and_all_tables_present_with_rls(db):
    assert {r["name"] for r in db.execute("select name from iss.schema_migrations")} >= {"0001_schema.sql", "0002_security.sql"}
    rows = db.execute("select relname, relrowsecurity from pg_class where relnamespace = 'iss'::regnamespace "
                      "and relkind = 'r'").fetchall()
    assert {r["relname"] for r in rows} == TABLES
    assert all(r["relrowsecurity"] for r in rows), [r["relname"] for r in rows if not r["relrowsecurity"]]


def test_embeddings_are_768_dimensions(db):
    dims = db.execute("""select attrelid::regclass::text as t, atttypmod from pg_attribute
                         where attname = 'embedding' and attrelid in ('iss.evidence_item'::regclass,
                         'iss.historical_case_summary'::regclass)""").fetchall()
    assert {d["atttypmod"] for d in dims} == {768} and len(dims) == 2


def test_app_role_is_restricted(db):
    role = db.execute("select rolbypassrls, rolsuper, rolinherit from pg_roles where rolname = 'iss_app'").fetchone()
    assert role == {"rolbypassrls": False, "rolsuper": False, "rolinherit": False}
    assert not db.execute("select exists(select 1 from pg_tables where schemaname = 'iss' and tableowner = 'iss_app')").fetchone()["exists"]
    assert not db.execute("select has_schema_privilege('anon', 'iss', 'usage')").fetchone()["has_schema_privilege"]


def _fails(db, sql, args=(), error=psycopg.errors.CheckViolation):
    with pytest.raises(error), db.transaction():
        db.execute(sql, args)


def test_constraints(db):
    _fails(db, "insert into iss.user_scope (user_id, lga_id, facility_id) values (%s, %s, %s)",
           [A, None, None])
    _fails(db, "insert into iss.investigation (facility_id, lga_id, objective, supervision_period) values (%s, %s, 'x', '2026-3')",
           [PHC[2], db.execute("select lga_id from iss.facility where id = %s", [PHC[2]]).fetchone()["lga_id"]])
    # facility and LGA must match
    _fails(db, "insert into iss.investigation (facility_id, lga_id, objective, supervision_period) "
               "select %s, id, 'x', '2026-R1' from iss.lga where name = 'Demo LGA South'", [PHC[2]],
           psycopg.errors.ForeignKeyViolation)
    attempt = new_attempt(db, new_investigation(db))
    _fails(db, "insert into iss.execution_attempt (execution_id, attempt_number, input, provider, model, prompt_version) "
               "select execution_id, 1, '{}', 'mock', 'mock', 'v1' from iss.execution_attempt where id = %s",
           [attempt], psycopg.errors.UniqueViolation)
    _fails(db, "insert into iss.case_comparison (investigation_id, finding_id, attempt_id, historical_case_id, similarity_score, "
               "similarity, differences, transferability_assessment, similarity_confidence, causation_caveat) "
               "values (%s, gen_random_uuid(), %s, gen_random_uuid(), 0.5, 's', 'd', 't', 'low', 'Same cause')",
           [S7, attempt])


def test_missing_link_needs_expected_evidence(db):
    finding = db.execute("""insert into iss.finding (investigation_id, attempt_id, classification, statement, why_it_matters, next_step)
                            values (%s, %s, 'missing_evidence', 's', 'w', 'n') returning id""",
                         [S7, new_attempt(db, S7)]).fetchone()["id"]
    _fails(db, "insert into iss.evidence_link (finding_id, role, rationale) values (%s, 'missing', 'r')", [finding])
    db.execute("insert into iss.evidence_link (finding_id, role, rationale, expected_evidence) values (%s, 'missing', 'r', 'Repair record')",
               [finding])


def test_confirmed_finding_needs_support_at_commit(db):
    with pytest.raises(psycopg.errors.RaiseException, match="gate_not_satisfied"):
        with db.transaction():
            db.execute("set constraints all immediate")
            db.execute("""insert into iss.finding (investigation_id, attempt_id, classification, statement, why_it_matters, next_step)
                          values (%s, %s, 'confirmed_finding', 's', 'w', 'n')""", [S7, new_attempt(db, S7)])


def test_append_only_and_never_deleted(db):
    _fails(db, "update iss.audit_event set action = 'x'", error=psycopg.errors.RaiseException)
    _fails(db, "delete from iss.audit_event", error=psycopg.errors.RaiseException)
    _fails(db, "delete from iss.investigation where id = %s", [S7], psycopg.errors.RaiseException)


def test_transition_rules(db):
    inv = new_investigation(db)
    _fails(db, "update iss.investigation set status = 'analysis' where id = %s", [inv], psycopg.errors.RaiseException)
    _fails(db, "update iss.investigation set status = 'closed', closed_at = now() where id = %s", [inv], psycopg.errors.RaiseException)
    walk(db, inv, "finding_review")
    db.execute("update iss.investigation set status = 'paused', paused_from_status = 'finding_review' where id = %s", [inv])
    _fails(db, "update iss.investigation set status = 'analysis', paused_from_status = null where id = %s", [inv],
           psycopg.errors.RaiseException)
    db.execute("update iss.investigation set status = 'finding_review', paused_from_status = null where id = %s", [inv])
    db.execute("update iss.investigation set status = 'cancelled' where id = %s", [inv])
    _fails(db, "update iss.investigation set status = 'analysis' where id = %s", [inv], psycopg.errors.RaiseException)
