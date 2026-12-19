"""Hackathon judging mode: with PUBLIC_DEMO on, requests without a token are a read-only demo viewer."""
import psycopg
import pytest
from fastapi.testclient import TestClient

from app.core.config import PUBLIC_DEMO_USER, settings
from app.main import app
from scripts.seed import sid
from tests.conftest import S7


def test_demo_identity_is_the_seeded_one():
    assert PUBLIC_DEMO_USER == sid("public-demo")


@pytest.fixture
def public(monkeypatch, owner):  # owner: migrations and seed applied, so the demo identity exists
    monkeypatch.setattr(settings, "public_demo", True)
    monkeypatch.setattr(settings, "supabase_url", settings.supabase_url or "https://example-ref.supabase.co")  # startup check
    with TestClient(app) as client:  # the real request path: no dependency overrides
        yield client


def test_off_by_default_a_token_is_required(monkeypatch):
    monkeypatch.setattr(settings, "public_demo", False)
    assert TestClient(app).get("/api/v1/me").status_code == 401


def test_visitors_read_synthetic_records_without_signing_in(public):
    me = public.get("/api/v1/me").json()
    assert (me["id"], me["role"]) == (str(PUBLIC_DEMO_USER), "viewer")
    assert public.get("/api/v1/investigations").json()["items"]
    for path in ("/facilities", f"/investigations/{S7}", f"/investigations/{S7}/findings", f"/investigations/{S7}/executions",
                 "/historical-cases", "/documents", f"/investigations/{S7}/actions", f"/investigations/{S7}/timeline",
                 f"/investigations/{S7}/extraction"):
        assert public.get("/api/v1" + path).status_code == 200, path


@pytest.mark.parametrize("method,path", [
    ("POST", "/investigations"), ("PATCH", f"/investigations/{S7}"), ("POST", f"/investigations/{S7}/executions"),
    ("POST", f"/investigations/{S7}/closure"), ("POST", "/documents"), ("DELETE", f"/investigations/{S7}"),
    ("POST", f"/investigations/{S7}/rerun"), ("POST", f"/investigations/{S7}/extraction/rerun"),
])
def test_visitors_cannot_change_anything(public, method, path):
    r = public.request(method, "/api/v1" + path, json={})
    assert r.status_code == 403 and "read-only" in r.json()["error"]["message"]


def test_a_token_is_still_verified(public):
    assert public.get("/api/v1/me", headers={"Authorization": "Bearer not-a-token"}).status_code == 401
    assert public.post("/api/v1/investigations", headers={"Authorization": "Basic x"}, json={}).status_code == 401


def test_service_role_checks_refuse_the_viewer(public, db):
    from app.services.facilities.service import me
    from app.services.common import require_role
    user = me(db, PUBLIC_DEMO_USER)
    for role in ("supervisor", "reviewer", "administrator"):
        with pytest.raises(Exception):
            require_role(user, role)


def test_database_refuses_writes_in_a_viewer_transaction(public):
    from app.core import db
    with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
        with db.pool.connection() as conn, conn.transaction():
            db.act_as(conn, PUBLIC_DEMO_USER)
            conn.execute("update iss.investigation set objective = objective where id = %s", [S7])
