"""Caller identity and facilities. Row-level security limits every query to the caller's scope."""
from uuid import UUID

import psycopg

from app.core.errors import ApiError
from app.services.common import cursor_clause, page


def me(conn: psycopg.Connection, user_id: UUID) -> dict:
    user = conn.execute("select id, display_name, role from iss.app_user where id = %s", [user_id]).fetchone()
    if not user:
        raise ApiError(403, "forbidden", "No application account for this identity")
    scopes = conn.execute("select lga_id, facility_id from iss.user_scope where user_id = %s", [user_id]).fetchall()
    return {**user, "lga_ids": [s["lga_id"] for s in scopes if s["lga_id"]],
            "facility_ids": [s["facility_id"] for s in scopes if s["facility_id"]]}


def list_facilities(conn: psycopg.Connection, cursor: str | None, limit: int) -> dict:
    where, args = cursor_clause(cursor)
    rows = conn.execute(f"select * from iss.facility where true{where} order by id limit %s", [*args, limit + 1]).fetchall()
    return page(rows, limit)
