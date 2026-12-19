from functools import cache
from uuid import UUID

import jwt
from fastapi import Header

from app.core.config import PUBLIC_DEMO_USER, settings
from app.core.errors import ApiError


def issuer() -> str:
    return settings.require("supabase_url").rstrip("/") + "/auth/v1"


@cache
def jwks() -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"{issuer()}/.well-known/jwks.json", cache_keys=True)


def current_user_id(authorization: str | None = Header(default=None)) -> UUID:
    """Verify a Supabase Auth access token and return its subject. Only `sub` is used: the database role and
    scope come from iss.app_user and iss.user_scope, never from token claims."""
    if authorization is None and settings.public_demo:
        return PUBLIC_DEMO_USER
    if not authorization or not authorization.lower().startswith("bearer "):
        raise ApiError(401, "unauthenticated", "Missing bearer token")
    token = authorization[7:]
    try:
        key = jwks().get_signing_key_from_jwt(token).key
        claims = jwt.decode(token, key, algorithms=["ES256", "RS256"], audience="authenticated", issuer=issuer(),
                            options={"require": ["exp", "sub", "aud", "iss"]})
        return UUID(claims["sub"])
    except Exception:
        raise ApiError(401, "unauthenticated", "Invalid or expired token") from None
