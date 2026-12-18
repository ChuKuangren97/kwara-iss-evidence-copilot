"""Identity on the production path: iss_app through the pooler, one pooled connection reused by every request,
real get_conn and token checking (only the signing key is local)."""
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.core import auth, db
from app.core.config import settings
from app.main import app
from tests.conftest import A, B, REVIEWER, S7

ISSUER_BASE = "https://example-ref.supabase.co"


@pytest.fixture
def real(monkeypatch, owner):
    key = ec.generate_private_key(ec.SECP256R1())

    class Jwks:
        def get_signing_key_from_jwt(self, _):
            return type("K", (), {"key": key.public_key()})

    monkeypatch.setattr(auth, "jwks", lambda: Jwks())
    monkeypatch.setattr(auth.settings, "supabase_url", ISSUER_BASE)
    # One connection, so every request below reuses whatever the previous request left behind.
    pool = ConnectionPool(settings.require("database_url"), min_size=1, max_size=1, kwargs={"row_factory": dict_row}, open=True)
    monkeypatch.setattr(db, "pool", pool)

    def call(user, url, **claims):
        body = {"sub": str(user), "aud": "authenticated", "iss": ISSUER_BASE + "/auth/v1", "exp": int(time.time()) + 60, **claims}
        return TestClient(app).get("/api/v1" + url, headers={"Authorization": "Bearer " + jwt.encode(body, key, algorithm="ES256")})

    yield call, pool
    pool.close()


def test_conflicting_identity_claims_use_only_sub(real):
    call, _ = real
    # B's token carrying A's id elsewhere, a privileged role and admin metadata: still B.
    r = call(B, "/me", user_id=str(A), role="service_role", app_metadata={"role": "administrator"}, user_metadata={"sub": str(A)})
    assert r.json()["id"] == str(B) and r.json()["role"] == "supervisor"
    assert call(B, f"/investigations/{S7}", role="service_role").status_code == 404


def test_cross_user_isolation_on_one_reused_connection(real):
    call, _ = real
    for _ in range(2):
        assert call(A, f"/investigations/{S7}").status_code == 200
        assert call(B, f"/investigations/{S7}").status_code == 404
        assert call(REVIEWER, f"/investigations/{S7}").status_code == 200
        assert call(B, "/me").json()["id"] == str(B)


def test_no_identity_survives_a_request(real):
    call, pool = real
    assert call(A, "/me").status_code == 200
    with pool.connection() as conn:
        row = conn.execute("""select current_user, current_setting('role') as role,
                                     coalesce(current_setting('request.jwt.claims', true), '') as claims,
                                     coalesce(current_setting('request.jwt.claim.sub', true), '') as sub""").fetchone()
    # Back to iss_app with no claims: it can read nothing until the next request's act_as.
    assert row == {"current_user": "iss_app", "role": "none", "claims": "", "sub": ""}


def test_stale_session_identity_is_overridden(real):
    """Even if a connection carried a session-level identity (which our code never sets), act_as wins."""
    _, pool = real
    with pool.connection() as conn:
        conn.execute("select set_config('request.jwt.claim.sub', %s, false), set_config('request.jwt.claims', %s, false)",
                     [str(A), '{"sub": "%s"}' % A])
        conn.commit()
        with conn.transaction():
            db.act_as(conn, B)
            uid = conn.execute("select auth.uid() as uid").fetchone()["uid"]
            seen = conn.execute("select count(*) from iss.investigation where id = %s", [S7]).fetchone()["count"]
        assert (uid, seen) == (B, 0)
        conn.execute("reset request.jwt.claim.sub; reset request.jwt.claims")
        conn.commit()


def test_restricted_role_unchanged(owner):
    role = owner.execute("select rolbypassrls, rolinherit, rolsuper from pg_roles where rolname = 'iss_app'").fetchone()
    members = owner.execute("select array_agg(r.rolname) as roles from pg_auth_members m join pg_roles r on r.oid = m.roleid "
                            "where m.member = 'iss_app'::regrole").fetchone()["roles"]
    assert role == {"rolbypassrls": False, "rolinherit": False, "rolsuper": False} and members == ["authenticated"]


def test_auth_uid_resolves_from_act_as(real):
    _, pool = real
    with pool.connection() as conn, conn.transaction():
        db.act_as(conn, A)
        assert conn.execute("select auth.uid() as uid").fetchone()["uid"] == A
