"""API v1. Request and response shapes follow docs/contracts/openapi.json."""
from uuid import UUID

from fastapi import APIRouter

from app.api.v1.deps import Conn, Limit, User
from app.schemas.common import (AuditEvent, Closure, CreateInvestigation, Facility, HistoricalCaseOriginal,
                                HistoricalCaseSummary, Investigation, InvestigationStatus, LinkSources, Me, Page, Reason,
                                UpdateInvestigation, WorkflowExecution)
from app.services.facilities import service as facilities
from app.services.history import service as history
from app.services.investigations import executions
from app.services.investigations import service as investigations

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
