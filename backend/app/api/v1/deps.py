from collections.abc import Callable
from typing import Annotated
from uuid import UUID

import psycopg
from fastapi import Depends, Header, Query

from app.core.auth import current_user_id
from app.core.db import get_conn, get_tx
from app.services.facilities.service import me

# scope="function": the transaction commits when the endpoint returns, before the response is sent.
Conn = Annotated[psycopg.Connection, Depends(get_conn, scope="function")]


def current_user(conn: Conn, user_id: UUID = Depends(current_user_id)) -> dict:
    return me(conn, user_id)


User = Annotated[dict, Depends(current_user)]
Tx = Annotated[Callable, Depends(get_tx)]
Limit = Annotated[int, Query(ge=1, le=100)]


def bearer_token(authorization: str | None = Header(default=None)) -> str | None:
    """The caller's own token, passed on to Supabase Storage so its policies apply to the caller."""
    return authorization[7:] if authorization and authorization.lower().startswith("bearer ") else None


Token = Annotated[str | None, Depends(bearer_token)]
