"""Corrective actions after drafting: human approval, implementation updates, follow-up evidence, assessment review.

Every decision is an append-only HumanDecision. Originals are never edited: a modification is a new record that
supersedes the proposal it changes.
"""
from datetime import date
from uuid import UUID

from psycopg.types.json import Jsonb

from app.core.errors import ApiError
from app.services.common import require_role
from app.services.investigations.service import change as change_investigation, get as get_investigation

OPEN = ("proposed", "awaiting_approval")
ACTIVE = ("in_progress", "awaiting_verification", "unresolved")  # approved work that can still receive evidence

SQL = """select c.*, a.provider, a.model,
  coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('made_by_name', iss.decision_maker_name(d.id)) order by d.decided_at, d.id)
     from iss.human_decision d where d.entity_type = 'corrective_action'
     and (d.entity_id = c.id or (d.entity_id = c.supersedes_id and d.decision in ('modify_and_approve','return_for_revision')))), '[]') as decisions,
  coalesce((select jsonb_agg(to_jsonb(u) || jsonb_build_object('recorded_by_name', iss.record_author(c.investigation_id, u.recorded_by))
     order by u.recorded_at, u.id) from iss.action_update u where u.corrective_action_id = c.id), '[]') as updates,
  coalesce((select jsonb_agg(to_jsonb(f) || jsonb_build_object('recorded_by_name', iss.record_author(c.investigation_id, f.recorded_by),
       'file_name', s.file_name, 'document_type', s.document_type) order by f.recorded_at, f.id)
     from iss.follow_up_evidence f join iss.source_document s on s.id = f.source_document_id
     where f.corrective_action_id = c.id), '[]') as follow_ups,
  coalesce((select jsonb_agg(to_jsonb(v) || jsonb_build_object('provider', x.provider, 'model', x.model,
       'decisions', coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('made_by_name', iss.decision_maker_name(d.id))
           order by d.decided_at) from iss.human_decision d where d.entity_type = 'verification_assessment' and d.entity_id = v.id), '[]'))
     order by v.created_at, v.id)
     from iss.verification_assessment v left join iss.execution_attempt x on x.id = v.attempt_id
     where v.corrective_action_id = c.id), '[]') as assessments
  from iss.corrective_action c left join iss.execution_attempt a on a.id = c.attempt_id"""

# A returned proposal waits for a revision until something supersedes it.
OPEN_RETURNS = """select r.* from iss.corrective_action r where r.investigation_id = %s and r.status = 'returned'
                  and not exists (select 1 from iss.corrective_action n where n.supersedes_id = r.id)"""


def list_actions(conn, investigation_id: UUID) -> list[dict]:
    get_investigation(conn, investigation_id)
    return conn.execute(SQL + " where c.investigation_id = %s order by c.created_at, c.deadline, c.id", [investigation_id]).fetchall()


def get_action(conn, action_id: UUID) -> dict:
    row = conn.execute(SQL + " where c.id = %s", [action_id]).fetchone()
    if not row:
        raise ApiError(404, "not_found", "Corrective action not found")
    return row


def _locked(conn, action_id: UUID) -> tuple[dict, dict]:
    """The action and its investigation, with the investigation row locked so decisions cannot interleave."""
    action = get_action(conn, action_id)
    conn.execute("select 1 from iss.investigation where id = %s for update", [action["investigation_id"]])
    return get_action(conn, action_id), get_investigation(conn, action["investigation_id"])


def _record(conn, inv, user, entity_type: str, entity_id, decision: str, rationale: str) -> dict:
    made = conn.execute("""insert into iss.human_decision (investigation_id, entity_type, entity_id, decision, rationale, made_by)
                           values (%s, %s, %s, %s, %s, %s) returning *""",
                        [inv["id"], entity_type, entity_id, decision, rationale, user["id"]]).fetchone()
    made["made_by_name"] = conn.execute("select iss.decision_maker_name(%s) as n", [made["id"]]).fetchone()["n"]
    return made


def decide(conn, user: dict, action_id: UUID, decision: str, rationale: str, modification: dict | None) -> dict:
    require_role(user, *(("supervisor", "reviewer") if decision == "return_for_revision" else ("supervisor",)))
    if (decision == "modify_and_approve") != (modification is not None):
        raise ApiError(422, "validation_error", "modification is given exactly when the decision is modify_and_approve")
    if modification and modification["deadline"] < date.today():
        raise ApiError(422, "validation_error", "The deadline cannot be in the past")
    action, inv = _locked(conn, action_id)
    if inv["status"] != "action_approval":
        raise ApiError(409, "invalid_transition", f"Proposals are decided during action approval; this investigation is {inv['status']}")
    if action["status"] not in OPEN:
        raise ApiError(409, "invalid_transition", f"This proposal is already {action['status']}")
    status = {"approve": "approved", "reject": "rejected"}.get(decision, "returned")
    conn.execute("update iss.corrective_action set status = %s where id = %s", [status, action_id])
    if modification:
        conn.execute("""insert into iss.corrective_action (investigation_id, finding_id, attempt_id, supersedes_id, proposed_action,
                          responsible_role, deadline, success_criteria, required_verification_evidence, rationale,
                          evidence_link_ids, comparison_ids, status, is_ai_generated, created_at)
                        select investigation_id, finding_id, attempt_id, id, %s, %s, %s, %s, %s, rationale, evidence_link_ids,
                          comparison_ids, 'approved', false, clock_timestamp() from iss.corrective_action where id = %s""",
                     [modification["proposed_action"], modification["responsible_role"], modification["deadline"],
                      Jsonb(modification["success_criteria"]), modification["required_verification_evidence"], action_id])
    made = _record(conn, inv, user, "corrective_action", action_id, decision, rationale)
    _after_approval(conn, inv)
    return made


def _after_approval(conn, inv: dict) -> None:
    """Nothing moves until every proposal is decided: returns go back to drafting, approvals start implementation."""
    statuses = [r["status"] for r in conn.execute("select status from iss.corrective_action where investigation_id = %s",
                                                  [inv["id"]]).fetchall()]
    if any(s in OPEN for s in statuses):
        return
    returned = conn.execute(OPEN_RETURNS, [inv["id"]]).fetchall()
    if returned:
        change_investigation(conn, inv, "status = 'action_proposal', status_reason = %s",
                             [f"{len(returned)} proposal(s) returned for revision"])
    elif "approved" in statuses:
        conn.execute("update iss.corrective_action set status = 'in_progress' where investigation_id = %s and status = 'approved'",
                     [inv["id"]])
        change_investigation(conn, inv, "status = 'action_in_progress', status_reason = null", [])
    else:
        change_investigation(conn, inv, "status = 'closure_review', status_reason = %s", ["Every proposal was rejected"])


def _require_active(action: dict, inv: dict) -> None:
    if inv["status"] != "action_in_progress":
        raise ApiError(409, "invalid_transition", f"Implementation is recorded while actions are in progress; this investigation is {inv['status']}")
    if action["status"] not in ACTIVE:
        raise ApiError(409, "invalid_transition", f"Only an approved, unverified action can be updated; this one is {action['status']}")


def add_update(conn, user: dict, action_id: UUID, progress: int, note: str) -> dict:
    require_role(user, "supervisor", "reviewer")
    action, inv = _locked(conn, action_id)
    _require_active(action, inv)
    conn.execute("insert into iss.action_update (corrective_action_id, progress, note, recorded_by) values (%s, %s, %s, %s)",
                 [action_id, progress, note, user["id"]])
    return get_action(conn, action_id)


def add_follow_up(conn, user: dict, action_id: UUID, document_id: UUID, item_ids: list[UUID], summary: str,
                  observed_on: date) -> dict:
    require_role(user, "supervisor")
    action, inv = _locked(conn, action_id)
    _require_active(action, inv)
    doc = conn.execute("select facility_id from iss.source_document where id = %s", [document_id]).fetchone()
    if not doc or doc["facility_id"] != inv["facility_id"]:
        raise ApiError(404, "not_found", "Document not found for this facility")
    if conn.execute("select 1 from iss.investigation_source where investigation_id = %s and source_document_id = %s",
                    [inv["id"], document_id]).fetchone():
        raise ApiError(409, "gate_not_satisfied", "This document is original evidence of the case; follow-up needs a later record")
    found = conn.execute("select count(*) as n from iss.evidence_item where source_document_id = %s and id = any(%s)",
                         [document_id, item_ids]).fetchone()["n"]
    if found != len(set(item_ids)):
        raise ApiError(422, "validation_error", "Evidence items must belong to the chosen document")
    approved = conn.execute("""select min(decided_at)::date as d from iss.human_decision where entity_type = 'corrective_action'
                               and decision in ('approve','modify_and_approve') and entity_id in (%s, %s)""",
                            [action_id, action["supersedes_id"]]).fetchone()["d"]
    if observed_on > date.today() or (approved and observed_on < approved):
        raise ApiError(422, "validation_error", "Observed date must be between the approval date and today")
    row = conn.execute("""insert into iss.follow_up_evidence (corrective_action_id, source_document_id, evidence_item_ids, summary,
                            observed_on, recorded_by) values (%s, %s, %s::uuid[], %s, %s, %s) returning *""",
                       [action_id, document_id, item_ids, summary, observed_on, user["id"]]).fetchone()
    conn.execute("update iss.corrective_action set status = 'awaiting_verification' where id = %s", [action_id])
    return row


def decide_assessment(conn, user: dict, assessment_id: UUID, decision: str, rationale: str) -> dict:
    require_role(user, *(("supervisor",) if decision == "accept" else ("supervisor", "reviewer")))
    row = conn.execute("select * from iss.verification_assessment where id = %s", [assessment_id]).fetchone()
    if not row:
        raise ApiError(404, "not_found", "Assessment not found")
    action, inv = _locked(conn, row["corrective_action_id"])
    if inv["status"] != "closure_review":
        raise ApiError(409, "invalid_transition", f"Assessments are reviewed in closure review; this investigation is {inv['status']}")
    if action["assessments"][-1]["id"] != str(assessment_id):
        raise ApiError(409, "invalid_transition", "A newer assessment exists for this action")
    status = "accepted" if decision == "accept" else "more_follow_up_requested"
    if not conn.execute("update iss.verification_assessment set human_review_status = %s where id = %s and human_review_status = 'pending'",
                        [status, assessment_id]).rowcount:
        raise ApiError(409, "invalid_transition", "This assessment has already been reviewed")
    made = _record(conn, inv, user, "verification_assessment", assessment_id, decision, rationale)
    if decision == "accept":
        verified = {"resolved": "verified", "partially_resolved": "unresolved", "unresolved": "unresolved"}.get(row["outcome"])
        if verified:
            conn.execute("update iss.corrective_action set status = %s where id = %s", [verified, action["id"]])
    else:
        change_investigation(conn, inv, "status = 'action_in_progress', status_reason = %s", [rationale])
    return made
