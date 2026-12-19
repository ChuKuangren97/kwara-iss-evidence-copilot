"""Local stand-in for Supabase Auth, for development only. Usage: python -m scripts.dev_auth

It serves the Supabase Auth endpoints the app uses (password and refresh-token grants, and the signing keys) on 127.0.0.1, for the
seeded synthetic demo users only, with a password you choose in DEV_AUTH_PASSWORD (environment or .env). The backend's token checks are
unchanged: point SUPABASE_URL at this server and the backend trusts it exactly as it would trust Supabase. Never set
a deployed backend's SUPABASE_URL to it. Keys are generated in memory at startup, so tokens die with the process.
"""
import hmac
import json
import os
import secrets
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

import jwt
from cryptography.hazmat.primitives.asymmetric import ec

from app.core.config import settings
from scripts.seed import load, sid

HOST, PORT = "127.0.0.1", 54321
TTL = 3600


def make_server(password: str, port: int = PORT) -> ThreadingHTTPServer:
    if len(password) < 8:
        raise SystemExit("DEV_AUTH_PASSWORD must be set to at least 8 characters")
    key, kid = ec.generate_private_key(ec.SECP256R1()), secrets.token_hex(8)
    jwk = {**json.loads(jwt.algorithms.ECAlgorithm.to_jwk(key.public_key())), "kid": kid, "alg": "ES256", "use": "sig"}
    users = {u["email"]: str(sid(u["key"])) for u in load()[0]["users"]}
    refresh: dict[str, str] = {}  # live refresh token -> email; each is single-use, as Supabase rotates them

    class Handler(BaseHTTPRequestHandler):
        def _send(self, status: int, body: dict | None = None):
            origin = self.headers.get("Origin", "")
            self.send_response(status)
            if urlsplit(origin).hostname in ("localhost", "127.0.0.1"):  # browser calls come only from the local frontend
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Headers", "apikey, authorization, content-type, x-client-info")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            if body is not None:
                self.wfile.write(json.dumps(body).encode())

        def do_OPTIONS(self):
            self._send(204)

        def do_GET(self):
            if self.path == "/auth/v1/.well-known/jwks.json":
                return self._send(200, {"keys": [jwk]})
            self._send(404, {"error": "not_found"})

        def do_POST(self):
            grant = {"/auth/v1/token?grant_type=password": "password",
                     "/auth/v1/token?grant_type=refresh_token": "refresh_token"}.get(self.path)
            if not grant:
                return self._send(404, {"error": "not_found"})
            try:
                body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 4096)) or b"{}")
                email, given = str(body.get("email", "")).lower(), str(body.get("password", ""))
                old = str(body.get("refresh_token", ""))
            except (ValueError, AttributeError):
                return self._send(400, {"error": "invalid_request", "error_description": "Invalid JSON"})
            if grant == "refresh_token":
                email = refresh.pop(old, "")
                if not email:
                    return self._send(400, {"error": "invalid_grant", "error_description": "Invalid Refresh Token"})
            elif email not in users or not hmac.compare_digest(given.encode(), password.encode()):
                return self._send(400, {"error": "invalid_grant", "error_description": "Invalid login credentials"})
            new = secrets.token_urlsafe(32)
            refresh[new] = email
            now = int(time.time())
            claims = {"sub": users[email], "aud": "authenticated", "role": "authenticated", "email": email,
                      "iss": f"http://{HOST}:{self.server.server_port}/auth/v1", "iat": now, "exp": now + TTL}
            token = jwt.encode(claims, key, algorithm="ES256", headers={"kid": kid})
            self._send(200, {"access_token": token, "token_type": "bearer", "expires_in": TTL, "expires_at": now + TTL,
                             "refresh_token": new, "user": {"id": users[email], "email": email}})

        def log_message(self, fmt, *args):  # no request bodies or tokens in logs
            sys.stderr.write(f"dev_auth {self.command} {self.path.split('?')[0]} {args[1] if len(args) > 1 else ''}\n")

    return ThreadingHTTPServer((HOST, port), Handler)


if __name__ == "__main__":
    configured = settings.dev_auth_password.get_secret_value() if settings.dev_auth_password else ""
    server = make_server(os.environ.get("DEV_AUTH_PASSWORD") or configured)
    print(f"Development sign-in at http://{HOST}:{server.server_port} for the synthetic demo users. "
          f"Set SUPABASE_URL to that address for the backend and frontend.")
    server.serve_forever()
