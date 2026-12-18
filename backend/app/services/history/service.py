"""Historical cases. Summaries are filtered by RLS (shared ones cross scope); the original needs facility scope."""
from uuid import UUID

import psycopg

from app.core.errors import not_found
from app.services.common import cursor_clause, page

SUMMARY = "select historical_case_id as id, * from iss.historical_case_summary"


def list_summaries(conn: psycopg.Connection, cursor: str | None, limit: int, issue_category: str | None) -> dict:
    where, args = cursor_clause(cursor)
    where = where.replace(" id >", " historical_case_id >")
    if issue_category:
        where += " and issue_category = %s"
        args.append(issue_category)
    rows = conn.execute(f"{SUMMARY} where true{where} order by historical_case_id limit %s", [*args, limit + 1]).fetchall()
    return page(rows, limit)


def get_summary(conn: psycopg.Connection, case_id: UUID) -> dict:
    row = conn.execute(f"{SUMMARY} where historical_case_id = %s", [case_id]).fetchone()
    if not row:
        raise not_found("Historical case")
    return row


def get_original(conn: psycopg.Connection, case_id: UUID) -> dict:
    row = conn.execute("""select c.id as historical_case_id, c.facility_id, c.title,
                                 array(select s.source_document_id from iss.historical_case_source s
                                       where s.historical_case_id = c.id order by 1) as source_document_ids
                          from iss.historical_case c where c.id = %s""", [case_id]).fetchone()
    if not row:
        raise not_found("Historical case")
    conn.execute("select iss.record_audit(null, 'historical_case.original_viewed', 'historical_case', %s)", [case_id])
    return row
