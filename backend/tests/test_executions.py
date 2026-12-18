import psycopg
import pytest

from app.core.errors import ApiError
from app.services.investigations import executions
from tests.conftest import A, B, acting, new_investigation

USER = {"id": A, "role": "supervisor"}


def start(db, inv):
    return executions.start(db, USER, inv, "evidence_analysis", {"evidence_item_ids": []}, "mock", "mock", "v1")


def test_retry_adds_attempt_and_keeps_history(db):
    inv = new_investigation(db)
    with acting(db, A):
        ex = start(db, inv)
        first = ex["attempts"][0]
        executions.mark_running(db, first["id"])
        executions.finish(db, first["id"], "failed", error_code="provider_error", error_message="timeout", retryable=True)
        ex = executions.retry(db, USER, ex["id"], "mock", "mock", "v1")
    assert [a["attempt_number"] for a in ex["attempts"]] == [1, 2]
    assert [a["status"] for a in ex["attempts"]] == ["failed", "queued"]
    assert ex["attempts"][0]["error_message"] == "timeout"
    assert ex["attempts"][1]["input"] == ex["attempts"][0]["input"]
    assert ex["status"] == "queued"  # mirrors the latest attempt


def test_finished_attempt_is_immutable(db):
    inv = new_investigation(db)
    with acting(db, A):
        ex = start(db, inv)
        attempt = ex["attempts"][0]["id"]
        executions.finish(db, attempt, "completed", output={"findings": []}, is_complete=True)
        with pytest.raises(ApiError):
            executions.finish(db, attempt, "failed", error_code="x")
    with pytest.raises(psycopg.errors.RaiseException, match="append_only"), db.transaction():
        db.execute("update iss.execution_attempt set output = '{}' where id = %s", [attempt])


def test_retry_only_after_failure_or_incomplete(db):
    inv = new_investigation(db)
    with acting(db, A):
        ex = start(db, inv)
        with pytest.raises(ApiError, match="queued"):
            executions.retry(db, USER, ex["id"], "mock", "mock", "v1")
        executions.finish(db, ex["attempts"][0]["id"], "completed", output={}, is_complete=False)
        assert len(executions.retry(db, USER, ex["id"], "mock", "mock", "v1")["attempts"]) == 2


def test_no_workflow_while_paused(db):
    inv = new_investigation(db)
    db.execute("update iss.investigation set status = 'paused', paused_from_status = 'initiated' where id = %s", [inv])
    with acting(db, A), pytest.raises(ApiError, match="paused"):
        start(db, inv)


def test_attempts_and_tools_are_audited_and_listed(api, db):
    inv = new_investigation(db)
    with acting(db, A):
        ex = start(db, inv)
        db.execute("insert into iss.tool_execution (attempt_id, sequence, tool_name) values (%s, 1, 'evidence.retrieve')",
                   [ex["attempts"][0]["id"]])
    body = api(A, "GET", f"/investigations/{inv}/executions").json()
    assert body["items"][0]["attempts"][0]["tool_executions"][0]["tool_name"] == "evidence.retrieve"
    assert api(B, "GET", f"/executions/{ex['id']}").status_code == 404
    actions = [r["action"] for r in db.execute(
        "select action from iss.audit_event where investigation_id = %s order by occurred_at", [inv]).fetchall()]
    assert actions[-2:] == ["workflow_execution.created", "execution_attempt.created"]
