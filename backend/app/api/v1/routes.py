"""API v1. Request and response shapes follow docs/contracts/openapi.json."""
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Response, UploadFile

from app.api.v1.deps import Conn, Limit, Token, Tx, User
from app.core.auth import current_user_id
from app.schemas.common import (AddActionUpdate, AddFollowUp, ClosureRecord, DecideAction, DecideAssessment, FollowUpEvidence,
                                AuditEvent, CaseComparison, Closure, CorrectiveAction, CreateInvestigation, DecideFinding, EvidenceItem, EvidenceReview,
                                Facility, Finding, HistoricalCaseOriginal, HumanDecision, HistoricalCaseSummary, Investigation,
                                InvestigationStatus, LinkSources, Me, Page, Period, Reason, SourceDocument, StartWorkflow,
                                UpdateInvestigation, WorkflowExecution)
from app.services.documents import service as documents
from app.services.facilities import service as facilities
from app.services.facilities.service import me
from app.services.history import service as history
from app.services.investigations import actions, executions
from app.services.investigations import service as investigations
from app.services.investigations import workflows

router = APIRouter(prefix="/api/v1")
I = "/investigations/{investigation_id}"


@router.get("/me", response_model=Me, tags=["session"])
def get_me(user: User):
    return user


@router.get("/facilities", response_model=Page[Facility], tags=["facilities"])
def list_facilities(conn: Conn, user: User, cursor: str | None = None, limit: Limit = 50):
    return facilities.list_facilities(conn, cursor, limit)


@router.post("/investigations", response_model=Investigation, status_code=201, tags=["investigations"])
def create_investigation(body: CreateInvestigation, conn: Conn, user: User):
    return investigations.create(conn, user, body.facility_id, body.objective, body.supervision_period)


@router.get("/investigations", response_model=Page[Investigation], tags=["investigations"])
def list_investigations(conn: Conn, user: User, cursor: str | None = None, limit: Limit = 50,
                        status: InvestigationStatus | None = None, facility_id: UUID | None = None, lga_id: UUID | None = None):
    return investigations.list_(conn, cursor, limit, status, facility_id, lga_id)


@router.get(I, response_model=Investigation, tags=["investigations"])
def get_investigation(investigation_id: UUID, conn: Conn, user: User):
    return investigations.get(conn, investigation_id)


@router.patch(I, response_model=Investigation, tags=["investigations"])
def update_investigation(investigation_id: UUID, body: UpdateInvestigation, conn: Conn, user: User):
    return investigations.update(conn, user, investigation_id, body.objective)


@router.post(I + "/sources", response_model=Investigation, tags=["investigations"])
def link_sources(investigation_id: UUID, body: LinkSources, conn: Conn, user: User):
    return investigations.link_sources(conn, user, investigation_id, body.source_document_ids, body.link_reason)


@router.get(I + "/timeline", response_model=Page[AuditEvent], tags=["investigations"])
def get_timeline(investigation_id: UUID, conn: Conn, user: User, cursor: str | None = None, limit: Limit = 50):
    return investigations.timeline(conn, investigation_id, cursor, limit)


@router.post(I + "/pause", response_model=Investigation, tags=["lifecycle"])
def pause(investigation_id: UUID, body: Reason, conn: Conn, user: User):
    return investigations.pause(conn, user, investigation_id, body.reason)


@router.post(I + "/resume", response_model=Investigation, tags=["lifecycle"])
def resume(investigation_id: UUID, body: Reason, conn: Conn, user: User):
    return investigations.resume(conn, user, investigation_id, body.reason)


@router.post(I + "/cancel", response_model=Investigation, tags=["lifecycle"])
def cancel(investigation_id: UUID, body: Reason, conn: Conn, user: User):
    return investigations.cancel(conn, user, investigation_id, body.reason)


@router.post(I + "/closure", response_model=Investigation, tags=["closure"])
def close(investigation_id: UUID, body: Closure, conn: Conn, user: User):
    return investigations.close(conn, user, investigation_id, body.decision, body.outcome, body.rationale)


@router.get(I + "/executions", response_model=Page[WorkflowExecution], tags=["workflows"])
def list_executions(investigation_id: UUID, conn: Conn, user: User):
    # shortcut: returns every execution in one page; paginate if an investigation ever has many runs.
    return {"items": executions.list_for(conn, investigation_id), "next_cursor": None}


@router.get("/executions/{execution_id}", response_model=WorkflowExecution, tags=["workflows"])
def get_execution(execution_id: UUID, conn: Conn, user: User):
    return executions.get(conn, execution_id)


@router.get("/historical-cases", response_model=Page[HistoricalCaseSummary], tags=["history"])
def list_historical_cases(conn: Conn, user: User, cursor: str | None = None, limit: Limit = 50,
                          issue_category: str | None = None):
    return history.list_summaries(conn, cursor, limit, issue_category)


@router.get("/historical-cases/{case_id}", response_model=HistoricalCaseSummary, tags=["history"])
def get_historical_case(case_id: UUID, conn: Conn, user: User):
    return history.get_summary(conn, case_id)


@router.get("/historical-cases/{case_id}/source", response_model=HistoricalCaseOriginal, tags=["history"])
def get_historical_case_source(case_id: UUID, conn: Conn, user: User):
    return history.get_original(conn, case_id)


@router.post("/documents", response_model=SourceDocument, status_code=202, tags=["evidence"])
def upload_document(conn: Conn, user: User, token: Token, file: UploadFile = File(...), facility_id: UUID = Form(...),
                    document_type: str = Form(..., min_length=1), supervision_period: Period = Form(...),
                    is_synthetic: bool = Form(...)):
    if not is_synthetic:  # ADR-006: only synthetic records are accepted
        from app.core.errors import ApiError
        raise ApiError(422, "validation_error", "Only synthetic documents are accepted")
    data = file.file.read(documents.MAX_BYTES + 1)
    return documents.upload(conn, user, token, facility_id, document_type, supervision_period, file.filename or "upload", data)


@router.get("/documents", response_model=Page[SourceDocument], tags=["evidence"])
def list_documents(conn: Conn, user: User, cursor: str | None = None, limit: Limit = 50, facility_id: UUID | None = None):
    return documents.list_documents(conn, cursor, limit, facility_id)


@router.get("/documents/{document_id}", response_model=SourceDocument, tags=["evidence"])
def get_document(document_id: UUID, conn: Conn, user: User):
    return documents.get(conn, document_id)


@router.get("/documents/{document_id}/content", tags=["evidence"], response_class=Response)
def get_document_content(document_id: UUID, conn: Conn, user: User, token: Token):
    doc, data = documents.content(conn, token, document_id)
    ext = doc["file_name"].rsplit(".", 1)[-1].lower()
    return Response(data, media_type=documents.CONTENT_TYPES.get(ext, "application/octet-stream"),
                    headers={"Content-Disposition": f'attachment; filename="{doc["id"]}.{ext}"'})


@router.get(I + "/extraction", tags=["evidence"])
def get_extraction(investigation_id: UUID, conn: Conn, user: User):
    investigations.get(conn, investigation_id)
    return {**documents.investigation_extraction(conn, investigation_id),
            "analysis_is_stale": workflows.analysis_is_stale(conn, investigation_id)}


@router.post(I + "/extraction/rerun", status_code=202, tags=["evidence"])
def rerun_case_extraction(investigation_id: UUID, body: Reason, conn: Conn, user: User, token: Token):
    investigations.get(conn, investigation_id)
    return documents.rerun_all(conn, user, token, investigation_id)


@router.post("/documents/{document_id}/extraction/rerun", status_code=202, tags=["evidence"])
def rerun_extraction(document_id: UUID, body: Reason, conn: Conn, user: User, token: Token):
    return documents.rerun_extraction(conn, user, token, document_id)


@router.post("/documents/{document_id}/extraction/accept", tags=["evidence"])
def accept_extraction(document_id: UUID, body: Reason, conn: Conn, user: User):
    return documents.accept_extraction(conn, user, document_id, body.reason)


@router.post(I + "/rerun", response_model=Investigation, status_code=201, tags=["investigations"])
def rerun_investigation(investigation_id: UUID, body: Reason, conn: Conn, user: User):
    return investigations.rerun(conn, user, investigation_id, body.reason)


@router.post("/documents/{document_id}/reprocess", response_model=SourceDocument, status_code=202, tags=["evidence"])
def reprocess_document(document_id: UUID, body: Reason, conn: Conn, user: User, token: Token):
    return documents.reprocess(conn, user, token, document_id)


@router.get("/evidence", response_model=Page[EvidenceItem], tags=["evidence"])
def list_evidence(conn: Conn, user: User, cursor: str | None = None, limit: Limit = 50, facility_id: UUID | None = None,
                  source_document_id: UUID | None = None, q: str | None = None, review_status: str | None = None):
    return documents.list_evidence(conn, cursor, limit, facility_id, source_document_id, q, review_status)


@router.get("/evidence/{evidence_id}", response_model=EvidenceItem, tags=["evidence"])
def get_evidence(evidence_id: UUID, conn: Conn, user: User):
    return documents.get_evidence(conn, evidence_id)


@router.post("/evidence/{evidence_id}/review", response_model=EvidenceItem, tags=["evidence"])
def review_evidence(evidence_id: UUID, body: EvidenceReview, conn: Conn, user: User):
    return documents.review_evidence(conn, user, evidence_id, body.decision, body.corrected_text, body.rationale)


@router.post(I + "/executions", response_model=WorkflowExecution, status_code=202, tags=["workflows"])
def start_workflow(investigation_id: UUID, body: StartWorkflow, tx: Tx, user_id: UUID = Depends(current_user_id)):
    # shortcut: runs synchronously in the request; Phase 5's orchestrator moves runs to the background.
    llm = workflows.ask_model(tx, user_id, workflow=body.workflow_name, investigation_id=investigation_id)
    with tx() as conn:
        return workflows.start(conn, me(conn, user_id), investigation_id, body.workflow_name, llm=llm)


@router.post("/executions/{execution_id}/retry", response_model=WorkflowExecution, status_code=202, tags=["workflows"])
def retry_execution(execution_id: UUID, body: Reason, tx: Tx, user_id: UUID = Depends(current_user_id)):
    llm = workflows.ask_model(tx, user_id, execution_id=execution_id)
    with tx() as conn:
        return workflows.retry(conn, me(conn, user_id), execution_id, llm=llm)


@router.get(I + "/findings", response_model=Page[Finding], tags=["findings"])
def list_findings(investigation_id: UUID, conn: Conn, user: User):
    return {"items": workflows.list_findings(conn, investigation_id), "next_cursor": None}


@router.post("/findings/{finding_id}/decisions", response_model=HumanDecision, status_code=201, tags=["findings"])
def decide_finding(finding_id: UUID, body: DecideFinding, conn: Conn, user: User):
    return workflows.decide_finding(conn, user, finding_id, body.decision, body.rationale)


@router.get("/findings/{finding_id}", response_model=Finding, tags=["findings"])
def get_finding(finding_id: UUID, conn: Conn, user: User):
    return workflows.get_finding(conn, finding_id)


@router.get(I + "/comparisons", response_model=Page[CaseComparison], tags=["history"])
def list_comparisons(investigation_id: UUID, conn: Conn, user: User):
    return {"items": workflows.list_comparisons(conn, investigation_id), "next_cursor": None}


@router.get(I + "/actions", response_model=Page[CorrectiveAction], tags=["actions"])
def list_actions(investigation_id: UUID, conn: Conn, user: User):
    return {"items": actions.list_actions(conn, investigation_id), "next_cursor": None}


@router.get("/actions/{action_id}", response_model=CorrectiveAction, tags=["actions"])
def get_action(action_id: UUID, conn: Conn, user: User):
    return actions.get_action(conn, action_id)


@router.post("/actions/{action_id}/decisions", response_model=HumanDecision, status_code=201, tags=["actions"])
def decide_action(action_id: UUID, body: DecideAction, conn: Conn, user: User):
    modification = body.modification.model_dump() if body.modification else None
    return actions.decide(conn, user, action_id, body.decision, body.rationale, modification)


@router.post("/actions/{action_id}/updates", response_model=CorrectiveAction, status_code=201, tags=["actions"])
def add_action_update(action_id: UUID, body: AddActionUpdate, conn: Conn, user: User):
    return actions.add_update(conn, user, action_id, body.progress, body.note)


@router.post("/actions/{action_id}/follow-up", response_model=FollowUpEvidence, status_code=201, tags=["verification"])
def add_follow_up(action_id: UUID, body: AddFollowUp, conn: Conn, user: User):
    return actions.add_follow_up(conn, user, action_id, body.source_document_id, body.evidence_item_ids, body.summary,
                                 body.observed_on)


@router.post("/assessments/{assessment_id}/decisions", response_model=HumanDecision, status_code=201, tags=["verification"])
def decide_assessment(assessment_id: UUID, body: DecideAssessment, conn: Conn, user: User):
    return actions.decide_assessment(conn, user, assessment_id, body.decision, body.rationale)


@router.get(I + "/closure", response_model=Page[ClosureRecord], tags=["investigations"])
def list_closures(investigation_id: UUID, conn: Conn, user: User):
    return {"items": investigations.closures(conn, investigation_id), "next_cursor": None}
