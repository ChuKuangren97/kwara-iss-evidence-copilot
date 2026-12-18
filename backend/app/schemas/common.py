from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Period = Annotated[str, StringConstraints(pattern=r"^[0-9]{4}-R[1-9]$")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
InvestigationStatus = Literal["initiated", "evidence_collection", "analysis", "finding_review", "historical_review",
                              "action_proposal", "action_approval", "action_in_progress", "verification",
                              "closure_review", "paused", "closed", "cancelled"]
ClosureOutcome = Literal["resolved", "partially_resolved", "unresolved", "insufficient_evidence", "no_action_required"]


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid")  # unknown request fields are rejected


class Page[T](BaseModel):
    items: list[T]
    next_cursor: str | None


class Me(BaseModel):
    id: UUID
    display_name: str
    role: str
    lga_ids: list[UUID]
    facility_ids: list[UUID]


class Facility(BaseModel):
    id: UUID
    lga_id: UUID
    name: str
    facility_type: str
    is_synthetic: bool


class Investigation(BaseModel):
    id: UUID
    reference: str
    facility_id: UUID
    lga_id: UUID
    objective: str
    supervision_period: str
    status: InvestigationStatus
    paused_from_status: InvestigationStatus | None
    status_reason: str | None
    created_by: UUID | None
    opened_at: datetime
    closed_at: datetime | None
    source_document_ids: list[UUID]


class CreateInvestigation(Request):
    facility_id: UUID
    objective: Text
    supervision_period: Period


class UpdateInvestigation(Request):
    objective: Text


class LinkSources(Request):
    source_document_ids: list[UUID] = Field(min_length=1)
    link_reason: Text


class Reason(Request):
    reason: Text


class Closure(Request):
    decision: Literal["close", "keep_open"]
    outcome: ClosureOutcome | None = None
    rationale: Text


class AuditEvent(BaseModel):
    id: UUID
    investigation_id: UUID | None
    actor_type: str
    actor_id: UUID | None
    action: str
    entity_type: str
    entity_id: UUID
    metadata: dict
    occurred_at: datetime


class ToolExecution(BaseModel):
    id: UUID
    sequence: int
    tool_name: str
    status: str
    input_refs: dict
    output_refs: dict
    error_message: str | None
    started_at: datetime
    finished_at: datetime | None


class ExecutionAttempt(BaseModel):
    id: UUID
    execution_id: UUID
    attempt_number: int
    status: str
    is_complete: bool
    input: dict
    output: dict | None
    error_code: str | None
    error_message: str | None
    retryable: bool | None
    provider: str
    model: str
    prompt_version: str
    queued_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    tool_executions: list[ToolExecution]


class WorkflowExecution(BaseModel):
    id: UUID
    investigation_id: UUID
    workflow_name: str
    status: str
    requested_by: UUID
    created_at: datetime
    attempts: list[ExecutionAttempt]


class HistoricalCaseSummary(BaseModel):
    id: UUID
    reference: str
    facility_type: str
    issue_category: str
    issue_summary: str
    context: str
    contributing_factors: str
    period: str
    intervention: str | None
    documented_outcome: str | None
    sharing_status: str
    is_synthetic: bool


class HistoricalCaseOriginal(BaseModel):
    historical_case_id: UUID
    facility_id: UUID
    title: str
    source_document_ids: list[UUID]


