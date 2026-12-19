"""Investigation lifecycle. The database trigger owns the transition table; this module adds roles, scope and gates.

Every status change is a conditional update on the status we read, so a concurrent change fails instead of
being overwritten.
"""
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from app.core.errors import ApiError, not_found
from app.services.common import cursor_clause, page, require_role

TERMINAL = ("closed", "cancelled")
SELECT = """select i.*, array(select s.source_document_id from iss.investigation_source s
                              where s.investigation_id = i.id order by s.linked_at, s.source_document_id) as source_document_ids,
                   coalesce((select jsonb_agg(jsonb_build_object('source_document_id', s.source_document_id,
                                'link_reason', s.link_reason, 'linked_at', s.linked_at) order by s.linked_at, s.source_document_id)
                             from iss.investigation_source s where s.investigation_id = i.id), '[]') as sources
            from iss.investigation i"""
# Actions that a supervisor approved, whatever has happened to them since.
APPROVED_ACTION = "status in ('approved','in_progress','awaiting_verification','verified','unresolved')"


def get(conn: psycopg.Connection, investigation_id: UUID) -> dict:
    row = conn.execute(SELECT + " where i.id = %s", [investigation_id]).fetchone()
    if not row:
        raise not_found("Investigation")
    return row


def list_(conn: psycopg.Connection, cursor: str | None, limit: int, status=None, facility_id=None, lga_id=None) -> dict:
    where, args = cursor_clause(cursor)
    for column, value in (("status", status), ("facility_id", facility_id), ("lga_id", lga_id)):
        if value is not None:
            where += f" and i.{column} = %s"
            args.append(value)
    rows = conn.execute(SELECT + f" where true{where.replace(' id >', ' i.id >')} order by i.id limit %s",
                        [*args, limit + 1]).fetchall()
    return page(rows, limit)


def create(conn: psycopg.Connection, user: dict, facility_id: UUID, objective: str, period: str) -> dict:
    require_role(user, "supervisor")
    facility = conn.execute("select id, lga_id from iss.facility where id = %s", [facility_id]).fetchone()
    if not facility:
        raise not_found("Facility")
    row = conn.execute("""insert into iss.investigation (facility_id, lga_id, objective, supervision_period, created_by)
                          values (%s, %s, %s, %s, %s) returning id""",
                       [facility_id, facility["lga_id"], objective, period, user["id"]]).fetchone()
    return get(conn, row["id"])


def change(conn: psycopg.Connection, investigation: dict, assignments: str, args: list) -> dict:
    done = conn.execute(f"update iss.investigation set {assignments}, updated_at = now() where id = %s and status = %s",
                        [*args, investigation["id"], investigation["status"]]).rowcount
    if not done:
        raise ApiError(409, "conflict", "Investigation changed concurrently; reload and retry")
    return get(conn, investigation["id"])


def _open(conn: psycopg.Connection, user: dict, investigation_id: UUID) -> dict:
    require_role(user, "supervisor")
    inv = get(conn, investigation_id)
    if inv["status"] in TERMINAL:
        raise ApiError(409, "invalid_transition", f"Investigation is {inv['status']}")
    return inv


def update(conn: psycopg.Connection, user: dict, investigation_id: UUID, objective: str) -> dict:
    inv = _open(conn, user, investigation_id)
    return change(conn, inv, "objective = %s", [objective])


def link_sources(conn: psycopg.Connection, user: dict, investigation_id: UUID, document_ids: list[UUID], reason: str) -> dict:
    inv = _open(conn, user, investigation_id)
    if inv["status"] not in ("initiated", "evidence_collection"):
        raise ApiError(409, "invalid_transition", f"Sources cannot be linked while {inv['status']}")
    found = conn.execute("select id from iss.source_document where id = any(%s) and facility_id = %s",
                         [document_ids, inv["facility_id"]]).fetchall()
    if len(found) != len(set(document_ids)):
        raise not_found("Source document for this facility")
    for document_id in set(document_ids):
        conn.execute("""insert into iss.investigation_source (investigation_id, source_document_id, link_reason, linked_by)
                        values (%s, %s, %s, %s) on conflict do nothing""", [inv["id"], document_id, reason, user["id"]])
    if inv["status"] == "initiated":
        return change(conn, inv, "status = 'evidence_collection'", [])
    return get(conn, inv["id"])


def rerun(conn: psycopg.Connection, user: dict, investigation_id: UUID, reason: str) -> dict:
    """A new investigation from a closed one: same question, facility, period and linked records; no workflow results
    or human decisions are copied, so it follows every gate from the start. The original is not changed."""
    require_role(user, "supervisor")
    original = get(conn, investigation_id)
    if original["status"] != "closed":
        raise ApiError(409, "invalid_transition", "Only a closed investigation can be rerun")
    new = create(conn, user, original["facility_id"], original["objective"], original["supervision_period"])
    if original["source_document_ids"]:
        new = link_sources(conn, user, new["id"], original["source_document_ids"], f"Linked in {original['reference']}; rerun: {reason}")
    conn.execute("select iss.record_audit(%s, 'investigation.rerun_from', 'investigation', %s, %s)",
                 [new["id"], original["id"], Jsonb({"original": original["reference"], "reason": reason})])
    conn.execute("select iss.record_audit(%s, 'investigation.rerun_created', 'investigation', %s, %s)",
                 [original["id"], new["id"], Jsonb({"rerun": new["reference"], "reason": reason})])
    return new


def _cancel_active_attempts(conn: psycopg.Connection, investigation_id: UUID, reason: str) -> None:
    # A late result for a cancelled attempt is discarded: finished attempts cannot change.
    conn.execute("""update iss.execution_attempt a set status = 'cancelled', finished_at = now(), error_message = %s
                    from iss.workflow_execution e
                    where e.id = a.execution_id and e.investigation_id = %s and a.status in ('queued','running')""",
                 [reason, investigation_id])


def pause(conn: psycopg.Connection, user: dict, investigation_id: UUID, reason: str) -> dict:
    inv = _open(conn, user, investigation_id)
    if inv["status"] == "paused":
        raise ApiError(409, "invalid_transition", "Investigation is already paused")
    _cancel_active_attempts(conn, inv["id"], f"Investigation paused: {reason}")
    return change(conn, inv, "status = 'paused', paused_from_status = status, status_reason = %s", [reason])


def resume(conn: psycopg.Connection, user: dict, investigation_id: UUID, reason: str) -> dict:
    inv = _open(conn, user, investigation_id)
    if inv["status"] != "paused":
        raise ApiError(409, "invalid_transition", "Only a paused investigation can be resumed")
    return change(conn, inv, "status = paused_from_status, paused_from_status = null, status_reason = %s", [reason])


def cancel(conn: psycopg.Connection, user: dict, investigation_id: UUID, reason: str) -> dict:
    inv = _open(conn, user, investigation_id)
    _cancel_active_attempts(conn, inv["id"], f"Investigation cancelled: {reason}")
    return change(conn, inv, "status = 'cancelled', paused_from_status = null, status_reason = %s", [reason])


def close(conn: psycopg.Connection, user: dict, investigation_id: UUID, decision: str, outcome: str | None,
          rationale: str) -> dict:
    inv = _open(conn, user, investigation_id)
    if inv["status"] != "closure_review":
        raise ApiError(409, "invalid_transition", "Closure is decided only in closure_review")
    if decision == "keep_open":
        return change(conn, inv, "status = 'action_in_progress', status_reason = %s", [rationale])
    if outcome is None:
        raise ApiError(422, "validation_error", "outcome is required to close")
    _check_closure_gate(conn, inv["id"], outcome)
    conn.execute("insert into iss.closure_decision (investigation_id, outcome, rationale, made_by) values (%s, %s, %s, %s)",
                 [inv["id"], outcome, rationale, user["id"]])
    return change(conn, inv, "status = 'closed', closed_at = now(), status_reason = %s", [rationale])


def closures(conn: psycopg.Connection, investigation_id: UUID) -> list[dict]:
    get(conn, investigation_id)
    return conn.execute("""select c.*, iss.record_author(c.investigation_id, c.made_by) as made_by_name
                           from iss.closure_decision c where c.investigation_id = %s order by c.decided_at""",
                        [investigation_id]).fetchall()


def _check_closure_gate(conn: psycopg.Connection, investigation_id: UUID, outcome: str) -> None:
    """no_action_required: no approved action. Otherwise each approved action has an accepted assessment;
    resolved also needs every one of those (the latest per action) to be resolved."""
    actions = conn.execute(f"""
        select a.id, (select case when v.human_review_status = 'accepted' then v.outcome end from iss.verification_assessment v
                      where v.corrective_action_id = a.id order by v.created_at desc limit 1) as accepted_outcome
        from iss.corrective_action a where a.investigation_id = %s and a.{APPROVED_ACTION}""", [investigation_id]).fetchall()
    if outcome == "no_action_required":
        if actions:
            raise ApiError(409, "gate_not_satisfied", "Approved actions exist; choose a verified outcome")
        return
    if not actions or any(a["accepted_outcome"] is None for a in actions):
        raise ApiError(409, "gate_not_satisfied", "Every approved action needs an accepted verification assessment")
    if outcome == "resolved" and any(a["accepted_outcome"] != "resolved" for a in actions):
        raise ApiError(409, "gate_not_satisfied", "resolved requires every accepted assessment to be resolved")


def timeline(conn: psycopg.Connection, investigation_id: UUID, cursor: str | None, limit: int) -> dict:
    get(conn, investigation_id)
    # Ordered by time for reading; the cursor is the last event's id, resolved to its timestamp.
    args: list = [investigation_id]
    where = ""
    if cursor:
        where = " and (occurred_at, id) > (select occurred_at, id from iss.audit_event where id = %s)"
        args.append(cursor_clause(cursor)[1][0])
    rows = conn.execute(f"select * from iss.audit_event where investigation_id = %s{where} "
                        "order by occurred_at, id limit %s", [*args, limit + 1]).fetchall()
    return page(rows, limit)
