from functools import cache
from uuid import UUID

import jwt
from fastapi import Header

from app.core.config import settings
from app.core.errors import ApiError


@cache
def jwks() -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"{settings.require('supabase_url')}/auth/v1/.well-known/jwks.json", cache_keys=True)


def current_user_id(authorization: str | None = Header(default=None)) -> UUID:
    """Verify a Supabase Auth access token (asymmetric signing keys) and return its subject."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise ApiError(401, "unauthenticated", "Missing bearer token")
    token = authorization[7:]
    try:
        key = jwks().get_signing_key_from_jwt(token).key
        claims = jwt.decode(token, key, algorithms=["ES256", "RS256"], audience="authenticated")
        return UUID(claims["sub"])
    except Exception:
        raise ApiError(401, "unauthenticated", "Invalid or expired token") from None
