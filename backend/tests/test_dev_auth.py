import json
import threading
import urllib.error
import urllib.request

import pytest

from app.core import auth
from scripts.dev_auth import make_server
from tests.conftest import A


@pytest.fixture
def emulator(monkeypatch):
    server = make_server("correct-horse", port=0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(auth.settings, "supabase_url", base)
    auth.jwks.cache_clear()
    yield base
    server.shutdown()
    auth.jwks.cache_clear()


def sign_in(base, email, password):
    req = urllib.request.Request(f"{base}/auth/v1/token?grant_type=password", method="POST",
                                 data=json.dumps({"email": email, "password": password}).encode(),
                                 headers={"Content-Type": "application/json", "Origin": "http://localhost:5173"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r), r.headers
    except urllib.error.HTTPError as e:
        return e.code, json.load(e), e.headers


def test_tokens_pass_the_unchanged_backend_checks(emulator):
    status, body, headers = sign_in(emulator, "supervisor.a@demo.invalid", "correct-horse")
    assert status == 200 and headers["Access-Control-Allow-Origin"] == "http://localhost:5173"
    assert auth.current_user_id(f"Bearer {body['access_token']}") == A


@pytest.mark.parametrize("email,password", [("supervisor.a@demo.invalid", "wrong-pass"), ("someone@else.test", "correct-horse")])
def test_bad_credentials_are_refused(emulator, email, password):
    status, body, _ = sign_in(emulator, email, password)
    assert status == 400 and body["error"] == "invalid_grant" and "access_token" not in body


def test_short_password_refused():
    with pytest.raises(SystemExit):
        make_server("short", port=0)


def test_demo_passwords_are_hashed_and_scoped_to_demo_users(owner):
    from scripts.set_demo_passwords import set_passwords
    with owner.transaction(force_rollback=True):
        assert set_passwords(owner, "a-long-demo-password") == 4
        row = owner.execute("select encrypted_password = extensions.crypt('a-long-demo-password', encrypted_password) as ok, "
                            "encrypted_password like '$2%%' as bcrypt from auth.users where id = %s", [A]).fetchone()
        assert row == {"ok": True, "bcrypt": True}
        assert owner.execute("select count(*) from auth.identities where user_id = %s and provider = 'email'", [A]).fetchone()["count"] == 1
    with pytest.raises(SystemExit):
        set_passwords(owner, "short")


def post(base, grant, body):
    req = urllib.request.Request(f"{base}/auth/v1/token?grant_type={grant}", method="POST", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def test_refresh_token_rotates_and_is_single_use(emulator):
    """Supabase's refresh grant: a valid refresh token returns a new session and a new refresh token, once."""
    _, first, _ = sign_in(emulator, "supervisor.a@demo.invalid", "correct-horse")
    assert first["refresh_token"]
    status, second = post(emulator, "refresh_token", {"refresh_token": first["refresh_token"]})
    assert status == 200 and second["refresh_token"] not in ("", first["refresh_token"])
    assert auth.current_user_id(f"Bearer {second['access_token']}") == A
    assert post(emulator, "refresh_token", {"refresh_token": first["refresh_token"]})[0] == 400  # already used
    assert post(emulator, "refresh_token", {"refresh_token": "made-up"})[0] == 400
