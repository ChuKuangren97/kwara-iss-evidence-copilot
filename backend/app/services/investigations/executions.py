"""Workflow execution history: one execution per requested run, one attempt per try, one row per tool call.

A retry is a new attempt; finished attempts are immutable (enforced by a database trigger). Running a workflow
is Phase 5; these functions are what the orchestrator will call.
"""
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from app.core.errors import ApiError, not_found
from app.services.investigations.service import get as get_investigation

RETRYABLE_STATES = ("failed", "cancelled")


def start(conn: psycopg.Connection, user: dict, investigation_id: UUID, workflow: str, input: dict,
          provider: str, model: str, prompt_version: str) -> dict:
    inv = get_investigation(conn, investigation_id)
    if inv["status"] in ("paused", "closed", "cancelled"):
        raise ApiError(409, "invalid_transition", f"No workflow can start while {inv['status']}")
    execution = conn.execute("""insert into iss.workflow_execution (investigation_id, workflow_name, requested_by)
                                values (%s, %s, %s) returning id""", [investigation_id, workflow, user["id"]]).fetchone()
    _new_attempt(conn, execution["id"], 1, input, provider, model, prompt_version)
    return get(conn, execution["id"])


def _new_attempt(conn, execution_id, number, input, provider, model, prompt_version) -> None:
    conn.execute("""insert into iss.execution_attempt (execution_id, attempt_number, input, provider, model, prompt_version)
                    values (%s, %s, %s, %s, %s, %s)""", [execution_id, number, Jsonb(input), provider, model, prompt_version])


def mark_running(conn: psycopg.Connection, attempt_id: UUID) -> None:
    conn.execute("update iss.execution_attempt set status = 'running', started_at = clock_timestamp() where id = %s and status = 'queued'",
                 [attempt_id])


def finish(conn: psycopg.Connection, attempt_id: UUID, status: str, *, output: dict | None = None, is_complete=False,
           error_code: str | None = None, error_message: str | None = None, retryable: bool | None = None) -> None:
    if status not in ("completed", "failed", "cancelled"):
        raise ValueError(status)
    done = conn.execute("""update iss.execution_attempt set status = %s, output = %s, is_complete = %s, error_code = %s,
                             error_message = %s, retryable = %s, finished_at = clock_timestamp()
                           where id = %s and status in ('queued','running')""",
                        [status, Jsonb(output) if output is not None else None, is_complete, error_code, error_message,
                         retryable, attempt_id]).rowcount
    if not done:
        raise ApiError(409, "invalid_transition", "Attempt already finished")


def retry(conn: psycopg.Connection, user: dict, execution_id: UUID, provider: str, model: str, prompt_version: str) -> dict:
    """New attempt with the same input."""
    latest = require_retryable(conn, execution_id)
    _new_attempt(conn, execution_id, latest["attempt_number"] + 1, latest["input"], provider, model, prompt_version)
    return get(conn, execution_id)


def require_retryable(conn: psycopg.Connection, execution_id: UUID) -> dict:
    """The latest attempt, if it failed, was cancelled or completed incomplete and the case is not halted."""
    execution = get(conn, execution_id)
    inv = get_investigation(conn, execution["investigation_id"])
    if inv["status"] in ("paused", "closed", "cancelled"):
        raise ApiError(409, "invalid_transition", f"No workflow can run while {inv['status']}")
    latest = execution["attempts"][-1]
    if not (latest["status"] in RETRYABLE_STATES or (latest["status"] == "completed" and not latest["is_complete"])):
        raise ApiError(409, "invalid_transition", f"Latest attempt is {latest['status']}; nothing to retry")
    return latest


def get(conn: psycopg.Connection, execution_id: UUID) -> dict:
    execution = conn.execute("select * from iss.workflow_execution where id = %s", [execution_id]).fetchone()
    if not execution:
        raise not_found("Execution")
    attempts = conn.execute("select * from iss.execution_attempt where execution_id = %s order by attempt_number",
                            [execution_id]).fetchall()
    tools = conn.execute("select * from iss.tool_execution where attempt_id = any(%s) order by sequence",
                         [[a["id"] for a in attempts]]).fetchall()
    for a in attempts:
        a["tool_executions"] = [t for t in tools if t["attempt_id"] == a["id"]]
    return {**execution, "attempts": attempts}


def list_for(conn: psycopg.Connection, investigation_id: UUID) -> list[dict]:
    get_investigation(conn, investigation_id)
    ids = conn.execute("select id from iss.workflow_execution where investigation_id = %s order by created_at, id",
                       [investigation_id]).fetchall()
    return [get(conn, r["id"]) for r in ids]
