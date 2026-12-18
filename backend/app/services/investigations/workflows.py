"""Run evidence_analysis and historical_intelligence for an investigation and persist their results.

Synchronous, in-process runs (Phase 5 adds the orchestrator, automatic retries and the remaining workflows).
Each run is an execution with numbered attempts; outputs become domain records only when an attempt completes.
"""
from uuid import UUID

import psycopg

from ai import providers
from ai.agent import workflows as wf
from ai.agent.contracts import InvalidOutput
from app.core.config import settings
from app.core.errors import ApiError
from app.services.common import require_role
from app.services.investigations import executions
from app.services.investigations.service import get as get_investigation

RUNNABLE = ("evidence_analysis", "historical_intelligence")
START_FROM = {"evidence_analysis": ("evidence_collection", "analysis"),
              "historical_intelligence": ("finding_review", "historical_review")}
STAGE = {"evidence_analysis": "analysis", "historical_intelligence": "historical_review"}
MOCK_METHOD = {"evidence_analysis": "rules-v1", "historical_intelligence": "templates-v1"}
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


def _analysis_input(conn, inv: dict) -> dict:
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


def _latest_analysis_findings(conn, investigation_id: UUID) -> list[dict]:
    return conn.execute("""select f.* from iss.finding f where f.attempt_id = (
                             select a.id from iss.execution_attempt a join iss.workflow_execution e on e.id = a.execution_id
                             where e.investigation_id = %s and e.workflow_name = 'evidence_analysis'
                               and a.status = 'completed' and a.is_complete
                             order by a.finished_at desc limit 1)
                           order by f.created_at, f.id""", [investigation_id]).fetchall()


def _historical_input(conn, inv: dict, min_similarity: float) -> dict:
    findings = _latest_analysis_findings(conn, inv["id"])
    if any(f["human_review_status"] not in ("confirmed", "rejected") for f in findings):
        raise ApiError(409, "gate_not_satisfied", "Every finding must be confirmed or rejected first")
    confirmed = [f for f in findings if f["human_review_status"] == "confirmed"]
    if not confirmed:
        raise ApiError(409, "gate_not_satisfied", "Historical comparison needs at least one confirmed finding")
    links = conn.execute("select id, finding_id from iss.evidence_link where finding_id = any(%s) order by id",
                         [[f["id"] for f in confirmed]]).fetchall()
    return {"investigation_id": str(inv["id"]), "facility_id": str(inv["facility_id"]), "lga_id": str(inv["lga_id"]),
            "supervision_period": inv["supervision_period"],
            "findings": [{"finding_id": str(f["id"]), "classification": f["classification"], "statement": f["statement"],
                          "evidence_link_ids": [str(l["id"]) for l in links if l["finding_id"] == f["id"]]} for f in confirmed],
            "retrieval": {"top_k": 5, "min_similarity": min_similarity, "issue_category": None}}


def start(conn: psycopg.Connection, user: dict, investigation_id: UUID, workflow: str, *, llm=None, embedder=None) -> dict:
    require_role(user, "supervisor")
    if workflow not in RUNNABLE:
        raise ApiError(409, "invalid_transition", f"{workflow} runs from Phase 5")
    inv = get_investigation(conn, investigation_id)
    if inv["status"] not in START_FROM[workflow]:
        raise ApiError(409, "invalid_transition", f"{workflow} cannot start while {inv['status']}")
    embedder = embedder or providers.embedder(settings)
    if workflow == "evidence_analysis":
        inp = _analysis_input(conn, inv)
    else:
        inp = _historical_input(conn, inv, MIN_SIMILARITY.get(embedder.provider, DEFAULT_MIN_SIMILARITY))
    _set_status(conn, inv, STAGE[workflow])
    execution = executions.start(conn, user, investigation_id, workflow, inp, *_labels(workflow, llm))
    return _run(conn, execution["id"], llm=llm, embedder=embedder)


def retry(conn: psycopg.Connection, user: dict, execution_id: UUID, *, llm=None, embedder=None) -> dict:
    require_role(user, "supervisor")
    execution = executions.get(conn, execution_id)
    if execution["workflow_name"] not in RUNNABLE:
        raise ApiError(409, "invalid_transition", f"{execution['workflow_name']} runs from Phase 5")
    executions.retry(conn, user, execution_id, *_labels(execution["workflow_name"], llm))
    return _run(conn, execution_id, llm=llm, embedder=embedder or providers.embedder(settings))


def _run(conn: psycopg.Connection, execution_id: UUID, *, llm, embedder) -> dict:
    execution = executions.get(conn, execution_id)
    attempt, workflow = execution["attempts"][-1], execution["workflow_name"]
    executions.mark_running(conn, attempt["id"])
    try:
        with conn.transaction():  # savepoint: a failed attempt leaves no partial domain records
            if workflow == "evidence_analysis":
                output = wf.evidence_analysis(conn, attempt["input"], llm)
                _persist_findings(conn, execution["investigation_id"], attempt["id"], output)
            else:
                output = wf.historical_intelligence(conn, attempt["input"], llm, embedder, settings.embedding_version)
                _persist_comparisons(conn, execution["investigation_id"], attempt["id"], output)
            executions.finish(conn, attempt["id"], "completed", output=output, is_complete=True)
    except (providers.ProviderError, InvalidOutput) as e:
        executions.finish(conn, attempt["id"], "failed", error_code=getattr(e, "code", "invalid_output"),
                          error_message=str(e)[:500], retryable=getattr(e, "retryable", True))
        return executions.get(conn, execution_id)
    if workflow == "evidence_analysis":
        _set_status(conn, get_investigation(conn, execution["investigation_id"]), "finding_review")
    return executions.get(conn, execution_id)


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


FINDINGS_SQL = """select f.*, a.provider, a.model,
                    coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'finding_id', l.finding_id, 'role', l.role,
                        'rationale', l.rationale, 'evidence_item_id', l.evidence_item_id, 'expected_evidence', l.expected_evidence)
                        order by l.role, l.id) from iss.evidence_link l where l.finding_id = f.id), '[]') as evidence_links
                  from iss.finding f join iss.execution_attempt a on a.id = f.attempt_id"""


def list_findings(conn, investigation_id: UUID) -> list[dict]:
    get_investigation(conn, investigation_id)
    return conn.execute(FINDINGS_SQL + " where f.investigation_id = %s order by f.created_at, f.id", [investigation_id]).fetchall()


def get_finding(conn, finding_id: UUID) -> dict:
    row = conn.execute(FINDINGS_SQL + " where f.id = %s", [finding_id]).fetchone()
    if not row:
        raise ApiError(404, "not_found", "Finding not found")
    return row


def list_comparisons(conn, investigation_id: UUID) -> list[dict]:
    get_investigation(conn, investigation_id)
    return conn.execute("""select c.*, a.provider, a.model from iss.case_comparison c
                           join iss.execution_attempt a on a.id = c.attempt_id
                           where c.investigation_id = %s order by c.created_at, c.similarity_score desc""",
                        [investigation_id]).fetchall()
