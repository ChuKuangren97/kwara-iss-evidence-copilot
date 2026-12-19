// Mirrors backend/app/schemas/common.py and docs/contracts/openapi.json. UUIDs and datetimes arrive as strings.

export type InvestigationStatus =
  | 'initiated' | 'evidence_collection' | 'analysis' | 'finding_review' | 'historical_review' | 'action_proposal'
  | 'action_approval' | 'action_in_progress' | 'verification' | 'closure_review' | 'paused' | 'closed' | 'cancelled';

export type Page<T> = {
  items: T[];
  next_cursor: string | null;
};

export type Me = {
  id: string;
  display_name: string;
  role: 'supervisor' | 'reviewer' | 'administrator' | string;
  lga_ids: string[];
  facility_ids: string[];
};

export type Facility = {
  id: string;
  lga_id: string;
  lga_name: string | null;
  name: string;
  facility_type: string;
  is_synthetic: boolean;
};

export type Investigation = {
  id: string;
  reference: string;
  facility_id: string;
  lga_id: string;
  objective: string;
  supervision_period: string;
  status: InvestigationStatus;
  paused_from_status: InvestigationStatus | null;
  status_reason: string | null;
  created_by: string | null;
  opened_at: string;
  closed_at: string | null;
  source_document_ids: string[];
  /** Each linked record with the reason a supervisor gave for including it. */
  sources: {source_document_id: string; link_reason: string; linked_at: string}[];
};

export type CreateInvestigation = {
  facility_id: string;
  objective: string;
  supervision_period: string;
};

export type AuditEvent = {
  id: string;
  investigation_id: string | null;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown>;
  occurred_at: string;
};

export type ExecutionAttempt = {
  id: string;
  execution_id: string;
  attempt_number: number;
  status: string;
  is_complete: boolean;
  /** What the workflow was given, e.g. evidence_item_ids and source_document_ids. */
  input: Record<string, unknown>;
  /** What it returned, e.g. findings or comparisons; null until the attempt completes. */
  output: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  retryable: boolean | null;
  provider: string;
  model: string;
  prompt_version: string;
  queued_at: string;
  started_at: string | null;
  finished_at: string | null;
  /** Each tool call the attempt made, with references (never content) to what it read and produced. */
  tool_executions: ToolExecution[];
};

export type ToolExecution = {
  id: string;
  sequence: number;
  tool_name: string;
  status: 'running' | 'succeeded' | 'failed' | string;
  input_refs: Record<string, unknown>;
  output_refs: Record<string, unknown>;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
};

export type WorkflowExecution = {
  id: string;
  investigation_id: string;
  workflow_name: string;
  status: string;
  requested_by: string;
  created_at: string;
  attempts: ExecutionAttempt[];
};

export type RunnableWorkflow = 'evidence_analysis' | 'historical_intelligence' | 'corrective_action' | 'verification';

export type SourceDocument = {
  id: string;
  facility_id: string;
  document_type: string;
  supervision_period: string;
  file_name: string;
  processing_status: string;
  review_status: string;
  content_hash: string | null;
  uploaded_by: string | null;
  is_synthetic: boolean;
};

export type DocumentExtraction = {
  document_id: string; file_name: string; document_type: string; supervision_period: string; processing_status: string; review_status: string;
  state: 'ready' | 'needs_review' | 'failed' | 'pending'; reason: string | null; low_confidence_locations: string[]; previous_versions: number;
};

export type CaseExtraction = {status: 'complete' | 'needs_review' | 'failed' | 'pending' | 'none'; documents: DocumentExtraction[]; analysis_is_stale: boolean};

export type EvidenceItem = {
  id: string;
  source_document_id: string;
  supersedes_id: string | null;
  observation_type: string;
  extracted_text: string;
  location_reference: string;
  extraction_status: string;
  extraction_confidence: number;
  extraction_method: string;
  structured: Record<string, unknown>;
  human_review_status: string;
  embedding_provider: string | null;
  embedding_model: string | null;
};

export type EvidenceLink = {
  id: string;
  finding_id: string;
  role: 'supports' | 'contradicts' | 'missing' | string;
  rationale: string;
  evidence_item_id: string | null;
  expected_evidence: string | null;
};

export type Classification =
  | 'confirmed_finding' | 'contradictory_evidence' | 'missing_evidence' | 'incomplete_evidence' | 'unverified_claim'
  | 'potential_risk' | 'ai_hypothesis';

export type Finding = {
  id: string;
  investigation_id: string;
  attempt_id: string;
  classification: Classification;
  statement: string;
  why_it_matters: string;
  next_step: string;
  is_ai_generated: boolean;
  human_review_status: string;
  provider: string;
  model: string;
  evidence_links: EvidenceLink[];
  /** Human decisions on this finding, oldest first; append-only. */
  decisions: HumanDecision[];
};

export type FindingDecisionKind = 'confirm' | 'reject' | 'request_more_evidence';

export type HumanDecision = {
  id: string;
  investigation_id: string;
  entity_type: 'finding' | 'corrective_action' | 'verification_assessment' | 'execution_attempt';
  entity_id: string;
  decision: string;
  rationale: string;
  made_by: string;
  /** Null when the reviewer's name is not readable to the caller. */
  made_by_name: string | null;
  decided_at: string;
};

export type CaseComparison = {
  id: string;
  investigation_id: string;
  finding_id: string;
  attempt_id: string;
  historical_case_id: string;
  similarity_score: number;
  similarity: string;
  differences: string;
  transferability_assessment: string;
  similarity_confidence: string;
  causation_caveat: string;
  provider: string;
  model: string;
};

export type HistoricalCaseSummary = {
  id: string;
  reference: string;
  facility_type: string;
  issue_category: string;
  issue_summary: string;
  context: string;
  contributing_factors: string;
  period: string;
  intervention: string | null;
  documented_outcome: string | null;
  sharing_status: 'draft' | 'shared' | 'withdrawn' | string;
  is_synthetic: boolean;
};

export type CorrectiveAction = {
  id: string;
  investigation_id: string;
  finding_id: string;
  attempt_id: string | null;
  supersedes_id: string | null;
  proposed_action: string;
  responsible_role: string;
  deadline: string;
  success_criteria: {id: string; text: string}[];
  required_verification_evidence: string;
  status: string;
  is_ai_generated: boolean;
  rationale: string | null;
  evidence_link_ids: string[];
  comparison_ids: string[];
  provider: string | null;
  model: string | null;
  created_at: string;
  decisions: HumanDecision[];
  updates: ActionUpdate[];
  follow_ups: FollowUp[];
  assessments: Assessment[];
};

export type ActionDecisionKind = 'approve' | 'modify_and_approve' | 'reject' | 'return_for_revision';
export type ActionModification = Pick<CorrectiveAction, 'proposed_action' | 'responsible_role' | 'deadline' | 'success_criteria' | 'required_verification_evidence'>;
export type ActionUpdate = {id: string; progress: number; note: string; recorded_by_name: string | null; recorded_at: string};
export type FollowUp = {
  id: string; corrective_action_id: string; source_document_id: string; evidence_item_ids: string[]; summary: string; observed_on: string;
  recorded_by_name: string | null; recorded_at: string; file_name: string | null; document_type: string | null;
};
export type Assessment = {
  id: string; outcome: string; unresolved_gaps: string[]; human_review_status: string; created_at: string; provider: string | null; model: string | null;
  criteria_results: {criterion_id: string; result: string; rationale: string; evidence_item_ids: string[]}[];
  decisions: HumanDecision[];
};
export type ClosureRecord = {id: string; outcome: string; rationale: string; made_by_name: string | null; decided_at: string};
