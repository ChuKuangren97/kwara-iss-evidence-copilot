import json
from contextlib import contextmanager
from uuid import UUID

import psycopg
from fastapi import Depends
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.core.auth import current_user_id
from app.core.config import PUBLIC_DEMO_USER

pool: ConnectionPool | None = None


def open_pool(url: str) -> None:
    global pool
    # check: the hosted pooler closes idle connections; test each one before use instead of failing the request with a 500.
    pool = ConnectionPool(url, min_size=1, max_size=5, kwargs={"row_factory": dict_row}, check=ConnectionPool.check_connection, open=True)


def act_as(conn: psycopg.Connection, user_id: UUID) -> None:
    """Run the rest of this transaction as `authenticated` with the caller's claims, so RLS applies."""
    # auth.uid() reads request.jwt.claim.sub before request.jwt.claims, so both are set, to the same id, transaction-locally.
    if user_id == PUBLIC_DEMO_USER:  # the database itself refuses any write by the public demo identity
        conn.execute("set transaction read only")
    sub = str(user_id)
    claims = json.dumps({"sub": sub, "role": "authenticated"})
    conn.execute("select set_config('request.jwt.claims', %s, true), set_config('request.jwt.claim.sub', %s, true), "
                 "set_config('role', 'authenticated', true)", [claims, sub])


def get_tx(user_id: UUID = Depends(current_user_id)):
    """For requests that must not hold a transaction across a slow call: each `with tx():` is its own, as the caller."""
    @contextmanager
    def tx():
        with pool.connection() as conn, conn.transaction():
            act_as(conn, user_id)
            yield conn
    return tx


def get_conn(user_id: UUID = Depends(current_user_id)):
    """One transaction per request, as the caller. Commits when the endpoint returns, before the response."""
    with pool.connection() as conn, conn.transaction():
        act_as(conn, user_id)
        yield conn
