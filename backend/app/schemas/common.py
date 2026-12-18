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




class SourceDocument(BaseModel):
    id: UUID
    facility_id: UUID
    document_type: str
    supervision_period: str
    file_name: str
    processing_status: str
    review_status: str
    content_hash: str | None
    uploaded_by: UUID | None
    is_synthetic: bool


class EvidenceItem(BaseModel):
    id: UUID
    source_document_id: UUID
    supersedes_id: UUID | None
    observation_type: str
    extracted_text: str
    location_reference: str
    extraction_status: str
    extraction_confidence: float
    extraction_method: str
    structured: dict
    human_review_status: str
    embedding_provider: str | None
    embedding_model: str | None


class EvidenceReview(Request):
    decision: Literal["verify", "flag", "correct"]
    corrected_text: str | None = None
    rationale: Text


class EvidenceLink(BaseModel):
    id: UUID
    finding_id: UUID
    role: str
    rationale: str
    evidence_item_id: UUID | None
    expected_evidence: str | None


class Finding(BaseModel):
    id: UUID
    investigation_id: UUID
    attempt_id: UUID
    classification: str
    statement: str
    why_it_matters: str
    next_step: str
    is_ai_generated: bool
    human_review_status: str
    provider: str  # "mock" marks deterministic rules, not model output
    model: str
    evidence_links: list[EvidenceLink]


class CaseComparison(BaseModel):
    id: UUID
    investigation_id: UUID
    finding_id: UUID
    attempt_id: UUID
    historical_case_id: UUID
    similarity_score: float
    similarity: str
    differences: str
    transferability_assessment: str
    similarity_confidence: str
    causation_caveat: str
    provider: str
    model: str


class StartWorkflow(Request):
    workflow_name: Literal["evidence_analysis", "historical_intelligence", "corrective_action", "verification"]
    instructions: str | None = None
