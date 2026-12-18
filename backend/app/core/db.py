import json
from uuid import UUID

import psycopg
from fastapi import Depends
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.core.auth import current_user_id

pool: ConnectionPool | None = None


def open_pool(url: str) -> None:
    global pool
    pool = ConnectionPool(url, min_size=1, max_size=5, kwargs={"row_factory": dict_row}, open=True)


def act_as(conn: psycopg.Connection, user_id: UUID) -> None:
    """Run the rest of this transaction as `authenticated` with the caller's claims, so RLS applies."""
    claims = json.dumps({"sub": str(user_id), "role": "authenticated"})
    conn.execute("select set_config('request.jwt.claims', %s, true), set_config('role', 'authenticated', true)", [claims])


def get_conn(user_id: UUID = Depends(current_user_id)):
    """One transaction per request, as the caller. Commits when the endpoint returns, before the response."""
    with pool.connection() as conn, conn.transaction():
        act_as(conn, user_id)
        yield conn
