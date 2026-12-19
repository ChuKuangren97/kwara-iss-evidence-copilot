"""Tests run against the hosted Supabase database. Each test runs in one transaction that is rolled back,
so nothing persists. Migrations and the (idempotent) seed are applied once per session."""
import uuid
from contextlib import contextmanager

import psycopg
import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.core.auth import current_user_id
from app.core.config import settings
from app.core.db import act_as, get_conn, get_tx
from app.main import app
from scripts.ingest import ingest
from scripts.migrate import migrate
from scripts.seed import seed, sid

A, B, REVIEWER, ADMIN = (sid(k) for k in ("supervisor-a", "supervisor-b", "reviewer", "admin"))
PHC = {n: sid(f"phc-0{n}") for n in range(1, 6)}
LGA_NORTH, LGA_CENTRAL, LGA_SOUTH = (sid(k) for k in ("lga-north", "lga-central", "lga-south"))
S7 = sid("inv-s7")
HC_WATER, HC_RECORDS = sid("hc-phc04-water"), sid("hc-phc05-records")
PATH = ["evidence_collection", "analysis", "finding_review", "historical_review", "action_proposal",
        "action_approval", "action_in_progress", "verification", "closure_review"]


@pytest.fixture(scope="session")
def owner():
    conn = psycopg.connect(settings.require("migration_database_url"), row_factory=dict_row, autocommit=True)
    migrate(conn)
    with conn.transaction():
        seed(conn)
    ingest(conn)
    yield conn
    conn.close()


@pytest.fixture
def db(owner):
    with owner.transaction(force_rollback=True):
        yield owner


@contextmanager
def acting(db, user_id):
    """Run the block as `authenticated` for user_id, exactly as a request does, then return to the owner."""
    try:
        with db.transaction():
            act_as(db, user_id)
            yield db
    finally:
        db.execute("reset role")
        db.execute("select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true)")


class Api:
    def __init__(self, client: TestClient):
        self.client = client

    def __call__(self, user, method, url, **kw):
        return self.client.request(method, "/api/v1" + url, headers={"x-test-user": str(user)}, **kw)


@pytest.fixture
def api(db):
    def conn_override(request: Request):
        with acting(db, uuid.UUID(request.headers["x-test-user"])):
            yield db

    def user_override(request: Request):
        return uuid.UUID(request.headers["x-test-user"])

    def tx_override(request: Request):
        return lambda: acting(db, uuid.UUID(request.headers["x-test-user"]))

    app.dependency_overrides[get_conn] = conn_override
    app.dependency_overrides[get_tx] = tx_override
    app.dependency_overrides[current_user_id] = user_override
    yield Api(TestClient(app))
    app.dependency_overrides.clear()


def new_user(db, role, *, lga=None, facility=None):
    uid = uuid.uuid4()
    db.execute("insert into auth.users (id, aud, role, email) values (%s, 'authenticated', 'authenticated', %s)",
               [uid, f"{uid}@test.invalid"])
    db.execute("insert into iss.app_user (id, display_name, role) values (%s, 'Test user', %s)", [uid, role])
    if lga or facility:
        db.execute("insert into iss.user_scope (user_id, lga_id, facility_id) values (%s, %s, %s)", [uid, lga, facility])
    return uid


def new_investigation(db, facility=PHC[2], lga=LGA_NORTH, by=A):
    return db.execute("""insert into iss.investigation (facility_id, lga_id, objective, supervision_period, created_by)
                         values (%s, %s, 'Test objective', '2026-R3', %s) returning id""", [facility, lga, by]).fetchone()["id"]


@pytest.fixture
def case(db):
    """A fresh investigation over the records seeded for S7, ready for analysis. Workflow tests use it instead of the
    shared demo investigation S7, whose state changes whenever someone runs a workflow from the app."""
    s7 = db.execute("select facility_id, lga_id, objective, supervision_period from iss.investigation where id = %s",
                    [S7]).fetchone()
    iid = db.execute("""insert into iss.investigation (facility_id, lga_id, objective, supervision_period, created_by)
                        values (%s, %s, %s, %s, %s) returning id""",
                     [s7["facility_id"], s7["lga_id"], s7["objective"], s7["supervision_period"], A]).fetchone()["id"]
    db.execute("""insert into iss.investigation_source (investigation_id, source_document_id, link_reason, linked_by)
                  select %s, source_document_id, link_reason, %s from iss.investigation_source where investigation_id = %s""",
               [iid, A, S7])
    # S7 links one low-confidence report; accept its reading (rolled back with the test) so analysis may run.
    db.execute("""update iss.source_document set review_status = 'human_verified' where processing_status = 'needs_review'
                  and id in (select source_document_id from iss.investigation_source where investigation_id = %s)""", [iid])
    walk(db, iid, "evidence_collection")
    return iid


def walk(db, investigation_id, to):
    for status in PATH[: PATH.index(to) + 1]:
        db.execute("update iss.investigation set status = %s where id = %s and status <> %s",
                   [status, investigation_id, status])


def new_attempt(db, investigation_id, status="completed", by=A):
    eid = db.execute("insert into iss.workflow_execution (investigation_id, workflow_name, requested_by) "
                     "values (%s, 'evidence_analysis', %s) returning id", [investigation_id, by]).fetchone()["id"]
    finished = "now()" if status in ("completed", "failed", "cancelled") else "null"
    error = "'provider_error'" if status == "failed" else "null"
    return db.execute(f"""insert into iss.execution_attempt (execution_id, attempt_number, status, input, provider, model,
                          prompt_version, finished_at, error_code) values (%s, 1, %s, %s, 'mock', 'mock', 'v1', {finished}, {error})
                          returning id""", [eid, status, Jsonb({})]).fetchone()["id"]


def new_action(db, investigation_id, status="approved"):
    attempt = new_attempt(db, investigation_id)
    finding = db.execute("""insert into iss.finding (investigation_id, attempt_id, classification, statement, why_it_matters,
                            next_step, human_review_status) values (%s, %s, 'potential_risk', 's', 'w', 'n', 'confirmed')
                            returning id""", [investigation_id, attempt]).fetchone()["id"]
    return db.execute("""insert into iss.corrective_action (investigation_id, finding_id, proposed_action, responsible_role,
                         deadline, success_criteria, required_verification_evidence, status)
                         values (%s, %s, 'Check water', 'Facility in-charge', '2027-01-31', %s, 'Dated log', %s) returning id""",
                      [investigation_id, finding, Jsonb([{"id": "c1", "text": "Water available"}]), status]).fetchone()["id"]


def new_assessment(db, action_id, outcome, review="accepted"):
    db.execute("""insert into iss.verification_assessment (corrective_action_id, outcome, criteria_results, human_review_status)
                  values (%s, %s, %s, %s)""",
               [action_id, outcome, Jsonb([{"criterion_id": "c1", "result": "met", "rationale": "r", "evidence_item_ids": []}]), review])


def doc_key(db, evidence_item_id):
    """The dataset key of the document an evidence item came from."""
    from scripts.seed import load
    _, docs = load()
    doc = db.execute("select source_document_id from iss.evidence_item where id = %s", [evidence_item_id]).fetchone()["source_document_id"]
    return next(d["key"] for d in docs if sid(d["key"]) == doc)


def confirm_all(db, investigation_id, status="confirmed"):
    db.execute("update iss.finding set human_review_status = %s where investigation_id = %s", [status, investigation_id])
