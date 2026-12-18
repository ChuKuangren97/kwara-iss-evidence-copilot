import logging
import time
import uuid

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from app.core import auth
from app.core.config import Settings
from app.core.logging import RedactSecrets
from app.main import app


ISSUER = "https://example-ref.supabase.co/auth/v1"


def token(key, drop=(), **claims):
    body = {"sub": str(uuid.uuid4()), "aud": "authenticated", "iss": ISSUER, "exp": int(time.time()) + 60, **claims}
    sub = body["sub"]
    for name in drop:
        body.pop(name)
    return sub, jwt.encode(body, key, algorithm="ES256")


@pytest.fixture
def keys(monkeypatch):
    private = ec.generate_private_key(ec.SECP256R1())

    class Jwks:
        def get_signing_key_from_jwt(self, _):
            return type("K", (), {"key": private.public_key()})

    monkeypatch.setattr(auth, "jwks", lambda: Jwks())
    monkeypatch.setattr(auth.settings, "supabase_url", "https://example-ref.supabase.co/")
    return private


def test_valid_token_gives_subject(keys):
    sub, t = token(keys)
    assert str(auth.current_user_id(f"Bearer {t}")) == sub


@pytest.mark.parametrize("bad", ["", "Basic abc", "Bearer nonsense"])
def test_bad_tokens_rejected(keys, bad):
    with pytest.raises(auth.ApiError) as e:
        auth.current_user_id(bad or None)
    assert e.value.status == 401


def test_expired_wrong_audience_and_foreign_key_rejected(keys):
    for t in (token(keys, exp=1)[1], token(keys, aud="anon")[1], token(ec.generate_private_key(ec.SECP256R1()))[1]):
        with pytest.raises(auth.ApiError):
            auth.current_user_id(f"Bearer {t}")


@pytest.mark.parametrize("missing", ["exp", "sub", "aud", "iss"])
def test_required_claims(keys, missing):
    with pytest.raises(auth.ApiError):
        auth.current_user_id(f"Bearer {token(keys, drop=[missing])[1]}")


@pytest.mark.parametrize("iss", ["https://other-ref.supabase.co/auth/v1", "https://example-ref.supabase.co",
                                 "https://example-ref.supabase.co/auth/v1/"])
def test_wrong_issuer_rejected(keys, iss):
    with pytest.raises(auth.ApiError):
        auth.current_user_id(f"Bearer {token(keys, iss=iss)[1]}")


def test_api_requires_a_token():
    r = TestClient(app).get("/api/v1/me")
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthenticated"


def test_require_names_missing_settings_only():
    s = Settings(_env_file=None, migration_database_url="postgresql://u:hunter2@h/db")
    with pytest.raises(RuntimeError) as e:
        s.require("database_url", "supabase_url")
    assert "DATABASE_URL" in str(e.value) and "SUPABASE_URL" in str(e.value)
    assert s.require("migration_database_url").endswith("/db")


def test_logs_redact_connection_passwords():
    record = logging.LogRecord("x", logging.ERROR, "", 0, "failed %s", ("postgresql://user.ref:s3cr3t@host:5432/db",), None)
    RedactSecrets().filter(record)
    assert "s3cr3t" not in record.getMessage() and "user.ref:***@host" in record.getMessage()
