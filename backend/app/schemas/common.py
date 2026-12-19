from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Period = Annotated[str, StringConstraints(pattern=r"^[0-9]{4}-R[1-9]$")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
# A gate decision's reason: long enough to say something a later reader can check.
Rationale = Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=2000)]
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
    lga_name: str | None  # null when the caller cannot read the LGA
    name: str
    facility_type: str
    is_synthetic: bool


class InvestigationSource(BaseModel):
    source_document_id: UUID
    link_reason: str
    linked_at: datetime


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
    sources: list[InvestigationSource]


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


class HumanDecision(BaseModel):
    id: UUID
    investigation_id: UUID
    entity_type: Literal["finding", "corrective_action", "verification_assessment", "execution_attempt"]
    entity_id: UUID
    decision: str
    rationale: str
    made_by: UUID
    made_by_name: str | None  # null when the reviewer's name is not readable to the caller
    decided_at: datetime


class DecideFinding(Request):
    decision: Literal["confirm", "reject", "request_more_evidence"]
    rationale: Rationale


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
    decisions: list[HumanDecision]  # oldest first; append-only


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


class ActionUpdate(BaseModel):
    id: UUID
    corrective_action_id: UUID
    progress: int
    note: str
    recorded_by: UUID
    recorded_by_name: str | None
    recorded_at: datetime


class FollowUpEvidence(BaseModel):
    id: UUID
    corrective_action_id: UUID
    source_document_id: UUID
    evidence_item_ids: list[UUID]
    summary: str
    observed_on: date
    recorded_by: UUID | None
    recorded_by_name: str | None = None
    recorded_at: datetime
    file_name: str | None = None
    document_type: str | None = None


class VerificationAssessment(BaseModel):
    id: UUID
    corrective_action_id: UUID
    attempt_id: UUID | None
    outcome: str
    criteria_results: list[dict]
    unresolved_gaps: list[str]
    is_ai_generated: bool
    human_review_status: str
    created_at: datetime
    provider: str | None
    model: str | None
    decisions: list[HumanDecision]


class CorrectiveAction(BaseModel):
    id: UUID
    investigation_id: UUID
    finding_id: UUID
    attempt_id: UUID | None
    supersedes_id: UUID | None
    proposed_action: str
    responsible_role: str
    deadline: date
    success_criteria: list[dict[str, str]]
    required_verification_evidence: str
    status: str
    is_ai_generated: bool
    rationale: str | None
    evidence_link_ids: list[UUID]
    comparison_ids: list[UUID]
    provider: str | None  # "mock" marks deterministic templates, not model output
    model: str | None
    created_at: datetime
    decisions: list[HumanDecision]
    updates: list[ActionUpdate]
    follow_ups: list[FollowUpEvidence]
    assessments: list[VerificationAssessment]


class Criterion(Request):
    id: Text
    text: Text


class ActionModification(Request):
    proposed_action: Text
    responsible_role: Text
    deadline: date
    success_criteria: Annotated[list[Criterion], Field(min_length=1)]
    required_verification_evidence: Text


class DecideAction(Request):
    decision: Literal["approve", "modify_and_approve", "reject", "return_for_revision"]
    rationale: Rationale
    modification: ActionModification | None = None


class AddActionUpdate(Request):
    progress: Annotated[int, Field(ge=0, le=100)]
    note: Text


class AddFollowUp(Request):
    source_document_id: UUID
    evidence_item_ids: Annotated[list[UUID], Field(min_length=1)]
    summary: Text
    observed_on: date


class DecideAssessment(Request):
    decision: Literal["accept", "request_more_follow_up"]
    rationale: Rationale


class ClosureRecord(BaseModel):
    id: UUID
    investigation_id: UUID
    outcome: str
    rationale: str
    made_by: UUID
    made_by_name: str | None
    decided_at: datetime


class StartWorkflow(Request):
    workflow_name: Literal["evidence_analysis", "historical_intelligence", "corrective_action", "verification"]
    instructions: str | None = None
