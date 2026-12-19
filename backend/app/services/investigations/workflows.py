"""Run evidence_analysis, historical_intelligence and corrective_action for an investigation and persist their results.

Synchronous, in-process runs (Phase 5 adds the orchestrator, automatic retries and the remaining workflows).
Each run is an execution with numbered attempts; outputs become domain records only when an attempt completes.
"""
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from ai import providers
from ai.agent import workflows as wf
from ai.agent.contracts import InvalidOutput
from app.core.config import settings
from app.core.errors import ApiError
from app.services.common import require_role
from app.services.documents import service as documents
from app.services.facilities.service import me
from app.services.investigations import executions
from app.services.investigations.actions import ACTIVE, OPEN_RETURNS
from app.services.investigations.service import change as change_investigation, get as get_investigation

RUNNABLE = ("evidence_analysis", "historical_intelligence", "corrective_action", "verification")
START_FROM = {"evidence_analysis": ("evidence_collection", "analysis"),
              "historical_intelligence": ("finding_review", "historical_review"),
              "corrective_action": ("historical_review", "action_proposal"),
              "verification": ("action_in_progress", "verification")}
STAGE = {"evidence_analysis": "analysis", "historical_intelligence": "historical_review",
         "corrective_action": "action_proposal", "verification": "verification"}
MOCK_METHOD = {"evidence_analysis": "rules-v1", "historical_intelligence": "templates-v1",
               "corrective_action": "drafts-v1", "verification": "verify-v1"}
MIN_SIMILARITY = {"mock": 0.25}  # tuned on the synthetic dataset for the hashing embedder; live models use 0.5
DEFAULT_MIN_SIMILARITY = 0.5


def _labels(workflow: str, llm) -> tuple[str, str, str]:
    """(provider, model, prompt_version) recorded on the attempt, so mocked runs are always identifiable."""
    if llm is None:
        return "mock", MOCK_METHOD[workflow], MOCK_METHOD[workflow]
    return llm.provider, llm.model, f"{workflow}.v1"


def _set_status(conn, inv: dict, status: str) -> None:
    if inv["status"] != status:
        conn.execute("update iss.investigation set status = %s, updated_at = now() where id = %s and status = %s",
                     [status, inv["id"], inv["status"]])


def require_extracted(conn, investigation_id) -> None:
    """Analysis reads only finished extraction: every linked document must be ready, naming the ones that are not."""
    blocking = [d for d in documents.investigation_extraction(conn, investigation_id)["documents"] if d["state"] != "ready"]
    if blocking:
        raise ApiError(409, "gate_not_satisfied", "Evidence extraction is not complete: " +
                       "; ".join(f"{d['file_name']} ({d['state'].replace('_', ' ')}): {d['reason']}" for d in blocking),
                       {"documents": blocking})


def analysis_is_stale(conn, investigation_id) -> bool:
    """True when an extraction rerun replaced a passage the latest complete analysis cited."""
    latest = conn.execute("""select a.input from iss.execution_attempt a join iss.workflow_execution x on x.id = a.execution_id
                             where x.investigation_id = %s and x.workflow_name = 'evidence_analysis' and a.status = 'completed'
                               and a.is_complete order by a.finished_at desc limit 1""", [investigation_id]).fetchone()
    ids = (latest or {}).get("input", {}).get("evidence_item_ids") or []
    return bool(ids) and conn.execute("""select exists (select 1 from iss.evidence_item n where n.supersedes_id = any(%s::uuid[])
                                         and n.extraction_method <> 'human') as s""", [ids]).fetchone()["s"]


def _analysis_input(conn, inv: dict) -> dict:
    require_extracted(conn, inv["id"])
    rows = conn.execute("""select e.id, e.source_document_id from iss.evidence_item e
                           join iss.investigation_source s on s.source_document_id = e.source_document_id
                           join iss.source_document d on d.id = e.source_document_id
                           where s.investigation_id = %s and d.processing_status in ('indexed','needs_review')
                             and e.human_review_status <> 'flagged'
                             and not exists (select 1 from iss.evidence_item n where n.supersedes_id = e.id)
                           order by e.id""", [inv["id"]]).fetchall()
    if not rows:
        raise ApiError(409, "gate_not_satisfied", "No processed evidence is linked to this investigation")
    return {"investigation_id": str(inv["id"]), "objective": inv["objective"], "facility_id": str(inv["facility_id"]),
            "lga_id": str(inv["lga_id"]), "supervision_period": inv["supervision_period"],
            "source_document_ids": sorted({str(r["source_document_id"]) for r in rows}),
            "evidence_item_ids": [str(r["id"]) for r in rows], "reviewer_instructions": None}


# The current run of a workflow: its latest complete attempt. Lists and gates both use it, so they never disagree;
# records from older or incomplete attempts stay reachable by id as history.
LATEST = """(select a.id from iss.execution_attempt a join iss.workflow_execution e on e.id = a.execution_id
             where e.investigation_id = %s and e.workflow_name = '{0}' and a.status = 'completed' and a.is_complete
             order by a.finished_at desc limit 1)"""


def _latest_analysis_findings(conn, investigation_id: UUID) -> list[dict]:
    return conn.execute("select f.* from iss.finding f where f.attempt_id = " + LATEST.format("evidence_analysis") +
                        " order by f.created_at, f.id", [investigation_id]).fetchall()


def _confirmed_findings(conn, inv: dict) -> list[dict]:
    """The finding gate: every current finding decided, at least one confirmed. Returned as ConfirmedFindingRef."""
    findings = _latest_analysis_findings(conn, inv["id"])
    if any(f["human_review_status"] not in ("confirmed", "rejected") for f in findings):
        raise ApiError(409, "gate_not_satisfied", "Every finding must be confirmed or rejected first")
    confirmed = [f for f in findings if f["human_review_status"] == "confirmed"]
    if not confirmed:
        raise ApiError(409, "gate_not_satisfied", "At least one confirmed finding is needed")
    links = conn.execute("select id, finding_id from iss.evidence_link where finding_id = any(%s) order by id",
                         [[f["id"] for f in confirmed]]).fetchall()
    return [{"finding_id": str(f["id"]), "classification": f["classification"], "statement": f["statement"],
             "evidence_link_ids": [str(l["id"]) for l in links if l["finding_id"] == f["id"]]} for f in confirmed]


def _historical_input(conn, inv: dict, min_similarity: float) -> dict:
    return {"investigation_id": str(inv["id"]), "facility_id": str(inv["facility_id"]), "lga_id": str(inv["lga_id"]),
            "supervision_period": inv["supervision_period"], "findings": _confirmed_findings(conn, inv),
            "retrieval": {"top_k": 5, "min_similarity": min_similarity, "issue_category": None}}


def _action_input(conn, inv: dict) -> dict:
    findings = _confirmed_findings(conn, inv)
    returned = {str(r["finding_id"]) for r in conn.execute(OPEN_RETURNS, [inv["id"]]).fetchall()}
    if returned:  # a revision redrafts only what was returned; decided proposals stand
        findings = [f for f in findings if f["finding_id"] in returned]
    done = conn.execute("select " + LATEST.format("historical_intelligence") + " as id", [inv["id"]]).fetchone()["id"]
    if not done:  # a comparison that found nothing still counts; one that never completed does not
        raise ApiError(409, "gate_not_satisfied", "Historical comparison must complete before actions are drafted")
    rows = conn.execute("select id from iss.case_comparison where attempt_id = %s and finding_id = any(%s::uuid[]) order by id",
                        [done, [f["finding_id"] for f in findings]]).fetchall()
    return {"investigation_id": str(inv["id"]), "facility_id": str(inv["facility_id"]), "findings": findings,
            "comparison_ids": [str(r["id"]) for r in rows], "revise_action_id": None, "reviewer_instructions": None}


def _verification_input(conn, inv: dict) -> dict:
    rows = conn.execute("""select c.id, c.finding_id, c.success_criteria, c.required_verification_evidence, c.evidence_link_ids,
                             c.supersedes_id from iss.corrective_action c
                           where c.investigation_id = %s and c.status::text = any(%s) order by c.created_at, c.id""",
                        [inv["id"], list(ACTIVE)]).fetchall()
    if not rows:
        raise ApiError(409, "gate_not_satisfied", "There is no approved action waiting for verification")
    actions = []
    for r in rows:
        approved = conn.execute("""select min(decided_at) as at from iss.human_decision where entity_type = 'corrective_action'
                                   and decision in ('approve','modify_and_approve') and entity_id in (%s, %s)""",
                                [r["id"], r["supersedes_id"]]).fetchone()["at"]
        if not approved:
            raise ApiError(409, "gate_not_satisfied", "An action without a recorded approval cannot be verified")
        items = conn.execute("""select distinct unnest(evidence_item_ids) as id from iss.follow_up_evidence
                                where corrective_action_id = %s order by 1""", [r["id"]]).fetchall()
        actions.append({"action_id": str(r["id"]), "finding_id": str(r["finding_id"]), "approved_at": approved.isoformat(),
                        "success_criteria": r["success_criteria"], "required_verification_evidence": r["required_verification_evidence"],
                        "original_evidence_link_ids": [str(x) for x in r["evidence_link_ids"]],
                        "follow_up_evidence_item_ids": [str(i["id"]) for i in items]})
    return {"investigation_id": str(inv["id"]), "actions": actions}


class _Answered:
    """A live model's reply (or failure), obtained with no transaction open, replayed inside the recording one."""

    def __init__(self, llm, request: tuple):
        self.provider, self.model, self._request = llm.provider, llm.model, request
        self._out = self._error = None
        try:
            self._out = llm.complete_json(*request)
        except providers.ProviderError as e:
            self._error = e

    def complete_json(self, *request) -> dict:
        if request != self._request:
            raise providers.ProviderError("evidence_changed", "The evidence changed while the model was working. Run it again.",
                                          retryable=True)
        if self._error:
            raise self._error
        return self._out


def ask_model(tx, user_id: UUID, *, workflow: str | None = None, investigation_id: UUID | None = None,
              execution_id: UUID | None = None):
    """The live model's answer for an evidence analysis run or retry, to pass to start() or retry() as `llm`.
    None in mock mode and for every other workflow, which still run on the deterministic tools."""
    if settings.llm_provider == providers.MOCK:
        return None
    with tx() as conn:
        require_role(me(conn, user_id), "supervisor")
        latest = None
        if execution_id:
            execution = executions.get(conn, execution_id)
            workflow, investigation_id = execution["workflow_name"], execution["investigation_id"]
        if workflow != "evidence_analysis":
            return None
        if execution_id:
            latest = executions.require_retryable(conn, execution_id)
        inv = get_investigation(conn, investigation_id)
        _require_stage(conn, inv, workflow)
        request = wf.analysis_request(conn, latest["input"] if latest else _analysis_input(conn, inv))
    try:
        llm = providers.llm(settings)
    except RuntimeError as e:  # names the missing variables, never their values
        raise ApiError(503, "internal_error", str(e)) from None
    return _Answered(llm, request)


def _require_stage(conn, inv: dict, workflow: str) -> None:
    stale = workflow != "verification" and analysis_is_stale(conn, inv["id"])
    # A stale analysis may be redone from review; nothing after it may start on evidence that has since changed.
    allowed = START_FROM[workflow] + (("finding_review", "action_approval") if stale and workflow == "evidence_analysis" else ())
    if inv["status"] not in allowed:
        raise ApiError(409, "invalid_transition", f"{workflow} cannot start while {inv['status']}")
    if stale and workflow != "evidence_analysis":
        raise ApiError(409, "gate_not_satisfied", "Evidence changed after the last analysis: an extraction rerun replaced "
                       "passages it cited. Run evidence analysis again first.")


def start(conn: psycopg.Connection, user: dict, investigation_id: UUID, workflow: str, *, llm=None, embedder=None) -> dict:
    require_role(user, "supervisor")
    if workflow not in RUNNABLE:
        raise ApiError(409, "invalid_transition", f"{workflow} is not built yet")
    # Lock the case so two simultaneous requests cannot both pass the stage check and duplicate records.
    conn.execute("select 1 from iss.investigation where id = %s for update", [investigation_id])
    inv = get_investigation(conn, investigation_id)
    _require_stage(conn, inv, workflow)
    embedder = embedder or providers.embedder(settings)
    if workflow == "evidence_analysis":
        inp = _analysis_input(conn, inv)
    elif workflow == "corrective_action":
        inp = _action_input(conn, inv)
    elif workflow == "verification":
        inp = _verification_input(conn, inv)
    else:
        inp = _historical_input(conn, inv, MIN_SIMILARITY.get(embedder.provider, DEFAULT_MIN_SIMILARITY))
    _set_status(conn, inv, STAGE[workflow])
    execution = executions.start(conn, user, investigation_id, workflow, inp, *_labels(workflow, llm))
    return _run(conn, execution["id"], llm=llm, embedder=embedder)


def retry(conn: psycopg.Connection, user: dict, execution_id: UUID, *, llm=None, embedder=None) -> dict:
    require_role(user, "supervisor")
    execution = executions.get(conn, execution_id)
    if execution["workflow_name"] not in RUNNABLE:
        raise ApiError(409, "invalid_transition", f"{execution['workflow_name']} is not built yet")
    name = execution["workflow_name"]
    if name != "historical_intelligence":  # an old failed run must not add records after a later success
        status = get_investigation(conn, execution["investigation_id"])["status"]
        if status not in START_FROM[name]:
            raise ApiError(409, "invalid_transition", f"{name} cannot run while {status}")
    executions.retry(conn, user, execution_id, *_labels(execution["workflow_name"], llm))
    return _run(conn, execution_id, llm=llm, embedder=embedder or providers.embedder(settings))


def _run(conn: psycopg.Connection, execution_id: UUID, *, llm, embedder) -> dict:
    execution = executions.get(conn, execution_id)
    attempt, workflow = execution["attempts"][-1], execution["workflow_name"]
    executions.mark_running(conn, attempt["id"])
    trace: list[dict] = []  # the tool calls this attempt made, recorded whether or not it succeeds
    try:
        with conn.transaction():  # savepoint: a failed attempt leaves no partial domain records
            if workflow == "evidence_analysis":
                output = wf.evidence_analysis(conn, attempt["input"], llm, trace)
                _persist_findings(conn, execution["investigation_id"], attempt["id"], output)
            elif workflow == "corrective_action":
                output = wf.corrective_action(conn, attempt["input"], llm, trace)
                _persist_actions(conn, execution["investigation_id"], attempt["id"], output)
            elif workflow == "verification":
                output = wf.verification(conn, attempt["input"], llm, trace)
                _persist_assessments(conn, attempt["id"], output)
            else:
                output = wf.historical_intelligence(conn, attempt["input"], llm, embedder, settings.embedding_version, trace)
                _persist_comparisons(conn, execution["investigation_id"], attempt["id"], output)
            _record_tools(conn, attempt["id"], trace)
            executions.finish(conn, attempt["id"], "completed", output=output, is_complete=True)
    except (providers.ProviderError, InvalidOutput) as e:
        _record_tools(conn, attempt["id"], trace)
        executions.finish(conn, attempt["id"], "failed", error_code=getattr(e, "code", "invalid_output"),
                          error_message=str(e)[:500], retryable=getattr(e, "retryable", True))
        return executions.get(conn, execution_id)
    if workflow == "evidence_analysis":
        _set_status(conn, get_investigation(conn, execution["investigation_id"]), "finding_review")
    elif workflow == "corrective_action":  # drafts exist and wait for a person; they stay `proposed`
        _set_status(conn, get_investigation(conn, execution["investigation_id"]), "action_approval")
    elif workflow == "verification":  # a recommendation for a person; closing is a separate human decision
        _set_status(conn, get_investigation(conn, execution["investigation_id"]), "closure_review")
    return executions.get(conn, execution_id)


def _record_tools(conn, attempt_id: UUID, trace: list[dict]) -> None:
    for n, call in enumerate(trace, 1):
        conn.execute("""insert into iss.tool_execution (attempt_id, sequence, tool_name, status, input_refs, output_refs,
                          finished_at) values (%s, %s, %s, 'succeeded', %s, %s, now())""",
                     [attempt_id, n, call["tool"], Jsonb(call["input"]), Jsonb(call["output"])])


def _persist_findings(conn, investigation_id: UUID, attempt_id: UUID, output: dict) -> None:
    for f in output["findings"]:
        fid = conn.execute("""insert into iss.finding (investigation_id, attempt_id, classification, statement, why_it_matters,
                                next_step) values (%s, %s, %s, %s, %s, %s) returning id""",
                           [investigation_id, attempt_id, f["classification"], f["statement"], f["why_it_matters"],
                            f["next_step"]]).fetchone()["id"]
        for link in f["evidence_links"]:
            conn.execute("""insert into iss.evidence_link (finding_id, evidence_item_id, role, rationale, expected_evidence)
                            values (%s, %s, %s, %s, %s)""",
                         [fid, link["evidence_item_id"], link["role"], link["rationale"], link["expected_evidence"]])


def _persist_comparisons(conn, investigation_id: UUID, attempt_id: UUID, output: dict) -> None:
    for c in output["comparisons"]:
        conn.execute("""insert into iss.case_comparison (investigation_id, finding_id, attempt_id, historical_case_id,
                          similarity_score, similarity, differences, transferability_assessment, similarity_confidence,
                          causation_caveat) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                     [investigation_id, c["finding_id"], attempt_id, c["historical_case_id"], c["similarity_score"],
                      c["similarity"], c["differences"], c["transferability_assessment"], c["similarity_confidence"],
                      c["causation_caveat"]])


def _persist_assessments(conn, attempt_id: UUID, output: dict) -> None:
    for a in output["assessments"]:
        conn.execute("""insert into iss.verification_assessment (corrective_action_id, attempt_id, outcome, criteria_results,
                          unresolved_gaps, created_at) values (%s, %s, %s, %s, %s, clock_timestamp())""",
                     [a["action_id"], attempt_id, a["outcome"], Jsonb(a["criteria_results"]), Jsonb(a["unresolved_gaps"])])


def _persist_actions(conn, investigation_id: UUID, attempt_id: UUID, output: dict) -> None:
    returned = {str(r["finding_id"]): r for r in conn.execute(OPEN_RETURNS, [investigation_id]).fetchall()}
    for a in output["actions"]:
        old = returned.pop(a["finding_id"], None)
        why = a["rationale"]
        if old:
            reason = conn.execute("""select rationale from iss.human_decision where entity_id = %s and decision = 'return_for_revision'
                                     order by decided_at desc limit 1""", [old["id"]]).fetchone()
            why += f" Redrafted after being returned: {reason['rationale']}" if reason else ""
        conn.execute("""insert into iss.corrective_action (investigation_id, finding_id, attempt_id, proposed_action,
                          responsible_role, deadline, success_criteria, required_verification_evidence, rationale,
                          evidence_link_ids, comparison_ids, status, is_ai_generated, supersedes_id, created_at)
                        values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::uuid[], %s::uuid[], 'proposed', true, %s, clock_timestamp())""",
                     [investigation_id, a["finding_id"], attempt_id, a["proposed_action"], a["responsible_role"], a["deadline"],
                      Jsonb(a["success_criteria"]), a["required_verification_evidence"], why, a["evidence_link_ids"],
                      a["informed_by_comparison_ids"], old["id"] if old else None])


FINDINGS_SQL = """select f.*, a.provider, a.model,
                    coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'finding_id', l.finding_id, 'role', l.role,
                        'rationale', l.rationale, 'evidence_item_id', l.evidence_item_id, 'expected_evidence', l.expected_evidence)
                        order by l.role, l.id) from iss.evidence_link l where l.finding_id = f.id), '[]') as evidence_links,
                    coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('made_by_name', iss.decision_maker_name(d.id))
                        order by d.decided_at, d.id)
                        from iss.human_decision d where d.entity_type = 'finding' and d.entity_id = f.id), '[]') as decisions
                  from iss.finding f join iss.execution_attempt a on a.id = f.attempt_id"""


def list_findings(conn, investigation_id: UUID) -> list[dict]:
    get_investigation(conn, investigation_id)
    return conn.execute(FINDINGS_SQL + " where f.attempt_id = " + LATEST.format("evidence_analysis") +
                        " order by f.created_at, f.id", [investigation_id]).fetchall()


def get_finding(conn, finding_id: UUID) -> dict:
    row = conn.execute(FINDINGS_SQL + " where f.id = %s", [finding_id]).fetchone()
    if not row:
        raise ApiError(404, "not_found", "Finding not found")
    return row


REVIEW_STATUS = {"confirm": "confirmed", "reject": "rejected", "request_more_evidence": "more_evidence_requested"}
DECIDED = ("confirmed", "rejected")


def decide_finding(conn, user: dict, finding_id: UUID, decision: str, rationale: str) -> dict:
    """Record a human decision on a finding of the investigation's current analysis run.

    confirmed and rejected are final for that run; more_evidence_requested stays open and may later be confirmed or
    rejected. Each call appends a HumanDecision (audited by trigger); earlier decisions are never changed.
    """
    # Data model: confirm and reject are the supervisor's; anyone who may write the case can ask for evidence.
    require_role(user, *(("supervisor",) if decision in ("confirm", "reject") else ("supervisor", "reviewer")))
    finding = conn.execute("select * from iss.finding where id = %s", [finding_id]).fetchone()
    if not finding:
        raise ApiError(404, "not_found", "Finding not found")
    inv = get_investigation(conn, finding["investigation_id"])
    finding["is_current"] = conn.execute("select %s = " + LATEST.format("evidence_analysis") + " as c",
                                         [finding["attempt_id"], inv["id"]]).fetchone()["c"] is True
    if inv["status"] != "finding_review":
        raise ApiError(409, "invalid_transition", f"Findings are decided during finding review; this investigation is {inv['status']}")
    if not finding["is_current"]:
        raise ApiError(409, "invalid_transition", "This finding is from an earlier analysis run; review the current findings")
    current = finding["human_review_status"]
    if current in DECIDED:
        raise ApiError(409, "invalid_transition", f"This finding is already {current}")
    if REVIEW_STATUS[decision] == current:
        raise ApiError(409, "conflict", "More evidence has already been requested for this finding")
    classification = finding["classification"]
    if decision == "confirm" and classification == "ai_hypothesis":
        if not conn.execute("select 1 from iss.evidence_link where finding_id = %s and role = 'supports'", [finding_id]).fetchone():
            raise ApiError(409, "gate_not_satisfied", "A hypothesis needs a supporting evidence link before it can be confirmed")
        classification = "confirmed_finding"  # promotion needs both the evidence and this human decision
    done = conn.execute("""update iss.finding set human_review_status = %s, classification = %s
                           where id = %s and human_review_status = %s""",
                        [REVIEW_STATUS[decision], classification, finding_id, current]).rowcount
    if not done:
        raise ApiError(409, "conflict", "This finding was decided concurrently; reload and retry")
    made = conn.execute("""insert into iss.human_decision (investigation_id, entity_type, entity_id, decision, rationale, made_by)
                           values (%s, 'finding', %s, %s, %s, %s) returning *""",
                        [inv["id"], finding_id, decision, rationale, user["id"]]).fetchone()
    _after_review(conn, inv)
    made["made_by_name"] = conn.execute("select iss.decision_maker_name(%s) as n", [made["id"]]).fetchone()["n"]
    return made


def _after_review(conn, inv: dict) -> None:
    """Once no current finding is pending, review is over: evidence requests send the case back for more records,
    and a review that confirmed nothing goes to closure. Otherwise historical comparison may start."""
    statuses = [f["human_review_status"] for f in _latest_analysis_findings(conn, inv["id"])]
    if "pending" in statuses:
        return
    requested = statuses.count("more_evidence_requested")
    if requested:
        change_investigation(conn, inv, "status = 'evidence_collection', status_reason = %s",
                             [f"More evidence was requested for {requested} finding{'s' if requested > 1 else ''}; "
                              "link the records and run evidence analysis again"])
    elif "confirmed" not in statuses:
        change_investigation(conn, inv, "status = 'closure_review', status_reason = %s",
                             ["Every finding was rejected; there is no finding to carry forward"])


def list_comparisons(conn, investigation_id: UUID) -> list[dict]:
    get_investigation(conn, investigation_id)
    return conn.execute("""select c.*, a.provider, a.model from iss.case_comparison c
                           join iss.execution_attempt a on a.id = c.attempt_id
                           where c.attempt_id = """ + LATEST.format("historical_intelligence") + """
                           order by c.created_at, c.similarity_score desc""",
                        [investigation_id]).fetchall()
