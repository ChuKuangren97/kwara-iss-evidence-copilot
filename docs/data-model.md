# Data Model

**Status: planned.** This document defines the intended entities, fields, relationships, constraints and lifecycle states. No migration or schema has been created yet; `supabase/migrations/` currently contains only a placeholder.

## 1. Modelling principles

- The **Investigation** is the aggregate root. Evidence, findings, comparisons, actions, verification and decisions hang off it.
- **Evidence items** are immutable extracts with provenance; corrections are new records with a `supersedes` link, not overwritten text.
- **Human decisions** and **audit events** are append-only.
- A **draft** AI output and its **approved** counterpart are distinct records or distinct states; an AI output never silently becomes authoritative.
- Historical cases are indexed separately from current evidence and explicitly labelled. The identifiable case record is restricted; only a de-identified summary is shared.
- All identifiers are stable and human-readable where useful (`INV-2026-0142`-style references), with UUID primary keys internally.

## 2. Entity relationship diagram

```mermaid
erDiagram
  LGA ||--o{ FACILITY : contains
  FACILITY ||--o{ INVESTIGATION : scoped_to
  FACILITY ||--o{ SOURCE_DOCUMENT : uploaded_for
  SOURCE_DOCUMENT ||--o{ EVIDENCE_ITEM : yields
  INVESTIGATION ||--o{ INVESTIGATION_SOURCE : links
  SOURCE_DOCUMENT ||--o{ INVESTIGATION_SOURCE : linked_by
  INVESTIGATION ||--o{ FINDING : contains
  FINDING ||--o{ EVIDENCE_LINK : supported_by
  EVIDENCE_ITEM ||--o{ EVIDENCE_LINK : referenced_by
  INVESTIGATION ||--o{ CASE_COMPARISON : compares
  HISTORICAL_CASE ||--|| HISTORICAL_CASE_SUMMARY : shared_as
  HISTORICAL_CASE ||--o{ CASE_COMPARISON : compared_as
  INVESTIGATION ||--o{ WORKFLOW_EXECUTION : records
  WORKFLOW_EXECUTION ||--|{ EXECUTION_ATTEMPT : attempted_by
  EXECUTION_ATTEMPT ||--o{ TOOL_EXECUTION : invokes
  EXECUTION_ATTEMPT ||--o{ FINDING : produces
  EXECUTION_ATTEMPT ||--o{ CASE_COMPARISON : produces
  EXECUTION_ATTEMPT ||--o{ CORRECTIVE_ACTION : drafts
  EXECUTION_ATTEMPT ||--o{ VERIFICATION_ASSESSMENT : produces
  FINDING ||--o{ CASE_COMPARISON : compared_for
  HISTORICAL_CASE ||--o{ HISTORICAL_CASE_SOURCE : evidenced_by
  SOURCE_DOCUMENT ||--o{ HISTORICAL_CASE_SOURCE : supports
  SOURCE_DOCUMENT ||--o{ FOLLOW_UP_EVIDENCE : submitted_as
  USER ||--o{ USER_SCOPE : assigned
  LGA ||--o{ USER_SCOPE : grants
  FACILITY ||--o{ USER_SCOPE : grants
  INVESTIGATION ||--o{ CORRECTIVE_ACTION : proposes
  FINDING ||--o{ CORRECTIVE_ACTION : justifies
  CORRECTIVE_ACTION ||--o{ FOLLOW_UP_EVIDENCE : assessed_with
  CORRECTIVE_ACTION ||--o{ VERIFICATION_ASSESSMENT : assessed_by
  INVESTIGATION ||--o{ HUMAN_DECISION : decided_by
  INVESTIGATION ||--o{ CLOSURE_DECISION : closed_by
  INVESTIGATION ||--o{ AUDIT_EVENT : logged_in
  USER ||--o{ HUMAN_DECISION : made_by
  USER ||--o{ CLOSURE_DECISION : made_by

  LGA {
    uuid id PK
    string name
    boolean is_synthetic
  }
  FACILITY {
    uuid id PK
    uuid lga_id FK
    string name
    string facility_type
    boolean is_synthetic
  }
  SOURCE_DOCUMENT {
    uuid id PK
    uuid facility_id FK
    string document_type
    string supervision_period
    string storage_path
    string processing_status
    string review_status
    string content_hash
    uuid uploaded_by FK
    boolean is_synthetic
  }
  EVIDENCE_ITEM {
    uuid id PK
    uuid source_document_id FK
    uuid supersedes_id FK
    string observation_type
    text extracted_text
    string location_reference
    string extraction_status
    numeric extraction_confidence
    string human_review_status
    vector embedding
    string embedding_provider
    string embedding_model
    string embedding_version
    string embedding_content_hash
    timestamptz embedded_at
  }
  INVESTIGATION {
    uuid id PK
    uuid facility_id FK
    uuid lga_id FK
    string reference
    text objective
    string supervision_period
    string status
    string paused_from_status
    text status_reason
    uuid created_by FK
    timestamptz opened_at
    timestamptz closed_at
  }
  INVESTIGATION_SOURCE {
    uuid investigation_id FK
    uuid source_document_id FK
    string link_reason
  }
  FINDING {
    uuid id PK
    uuid investigation_id FK
    uuid attempt_id FK
    string classification
    text statement
    text why_it_matters
    text next_step
    boolean is_ai_generated
    string human_review_status
  }
  EVIDENCE_LINK {
    uuid id PK
    uuid finding_id FK
    uuid evidence_item_id FK
    string role
    text rationale
    text expected_evidence
  }
  HISTORICAL_CASE {
    uuid id PK
    uuid facility_id FK
    string title
    boolean is_synthetic
  }
  HISTORICAL_CASE_SUMMARY {
    uuid historical_case_id PK, FK
    string reference
    string facility_type
    string issue_category
    string issue_summary
    text context
    text contributing_factors
    string period
    text intervention
    text documented_outcome
    string sharing_status
    string deidentified_by
    timestamptz deidentified_at
    boolean is_synthetic
    vector embedding
    string embedding_provider
    string embedding_model
    string embedding_version
    string embedding_content_hash
    timestamptz embedded_at
  }
  HISTORICAL_CASE_SOURCE {
    uuid historical_case_id FK
    uuid source_document_id FK
  }
  CASE_COMPARISON {
    uuid id PK
    uuid investigation_id FK
    uuid finding_id FK
    uuid attempt_id FK
    uuid historical_case_id FK
    numeric similarity_score
    text similarity
    text differences
    text transferability_assessment
    string similarity_confidence
    text causation_caveat
  }
  WORKFLOW_EXECUTION {
    uuid id PK
    uuid investigation_id FK
    string workflow_name
    string status
    uuid requested_by FK
    timestamptz created_at
  }
  EXECUTION_ATTEMPT {
    uuid id PK
    uuid execution_id FK
    int attempt_number
    string status
    boolean is_complete
    jsonb input
    jsonb output
    string error_code
    text error_message
    boolean retryable
    string provider
    string model
    string prompt_version
    timestamptz queued_at
    timestamptz started_at
    timestamptz finished_at
  }
  TOOL_EXECUTION {
    uuid id PK
    uuid attempt_id FK
    int sequence
    string tool_name
    string status
    jsonb input_refs
    jsonb output_refs
    text error_message
    timestamptz started_at
    timestamptz finished_at
  }
  CORRECTIVE_ACTION {
    uuid id PK
    uuid investigation_id FK
    uuid finding_id FK
    uuid attempt_id FK
    uuid supersedes_id FK
    text proposed_action
    string responsible_role
    date deadline
    jsonb success_criteria
    text required_verification_evidence
    string status
    boolean is_ai_generated
  }
  FOLLOW_UP_EVIDENCE {
    uuid id PK
    uuid corrective_action_id FK
    uuid source_document_id FK
    jsonb evidence_item_ids
    text summary
    date observed_on
    timestamptz recorded_at
  }
  VERIFICATION_ASSESSMENT {
    uuid id PK
    uuid corrective_action_id FK
    uuid attempt_id FK
    string outcome
    jsonb criteria_results
    jsonb unresolved_gaps
    boolean is_ai_generated
    string human_review_status
  }
  HUMAN_DECISION {
    uuid id PK
    uuid investigation_id FK
    string entity_type
    uuid entity_id
    string decision
    text rationale
    uuid made_by FK
    timestamptz decided_at
  }
  CLOSURE_DECISION {
    uuid id PK
    uuid investigation_id FK
    string outcome
    text rationale
    uuid made_by FK
    timestamptz decided_at
  }
  AUDIT_EVENT {
    uuid id PK
    uuid investigation_id FK
    string actor_type
    uuid actor_id
    string action
    string entity_type
    uuid entity_id
    jsonb metadata
    timestamptz occurred_at
  }
  USER {
    uuid id PK
    string display_name
    string role
    boolean is_demo_user
  }
  USER_SCOPE {
    uuid id PK
    uuid user_id FK
    uuid lga_id FK
    uuid facility_id FK
  }
```

## 3. Core entities

### Investigation (aggregate root)

| Field | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | Internal key |
| `reference` | text, unique | Human-facing ID |
| `facility_id`, `lga_id` | uuid FK | Scope |
| `objective` | text | Investigation question supplied by supervisor |
| `supervision_period` | text | Period under review, `YYYY-Rn` (for example `2026-R3`), so periods sort correctly |
| `status` | enum | See lifecycle below |
| `paused_from_status` | enum, nullable | Stage to restore on resume; set only while `paused` |
| `status_reason` | text, nullable | Why the investigation was paused or cancelled |
| `created_by` | uuid FK | Supervisor |
| `opened_at`, `closed_at` | timestamptz | Timing |

Constraints: exactly one facility and LGA; objective required; closing requires a `ClosureDecision`. An investigation is never deleted; it is closed and preserved.

### SourceDocument and EvidenceItem

`SourceDocument` records the uploaded file, its facility, document type, supervision period, storage path, processing status (`queued`, `extracting`, `structuring`, `needs_review`, `indexed`, `failed`) and review status (`unverified`, `edited_needs_confirmation`, `human_verified`, `flagged`).

`EvidenceItem` records the extracted observation, its source document, location reference (page, cell or passage), extraction status, confidence, extraction method (for example `pdf-reader+rules-v1`), a structured observation (`structured`: topic, status, completion claim, evidence stated as absent), human review status and optional embedding. The structured observation records what the passage says, not whether it is true. Extraction confidence describes extraction quality, never truth. Corrections create a new item with `supersedes_id`. Both records use the review values `unverified`, `edited_needs_confirmation`, `human_verified` and `flagged`.

### Finding and EvidenceLink

`Finding` holds a classified statement, why it matters, a next step and provenance flags (`is_ai_generated`, `human_review_status`). `EvidenceLink` is explicit about the relationship: `supports`, `contradicts`, `missing` or `incomplete`. A finding with no supporting link cannot be classified as confirmed. Every finding has at least one link. A `missing` link has no evidence item and instead states the `expected_evidence`; the producing attempt's input records which documents were searched.

`Finding.human_review_status` is `pending`, `confirmed`, `rejected`, `more_evidence_requested` or `further_investigation_requested`. Classification and review status are separate: review records the human decision, classification describes the evidence.

### HistoricalCase, HistoricalCaseSummary and CaseComparison

`HistoricalCase` is the identifiable record of a past issue: its facility and, through `HistoricalCaseSource`, its source documents. `HistoricalCaseSummary` is the only representation that crosses access scope: the de-identified issue, context, intervention and documented outcome, keyed by the same ID. They are separate tables because row-level security filters rows, not columns. See [historical sharing](#historical-case-sharing).

`CaseComparison` attaches a case to an investigation and names the current finding, the historical case, the producing attempt, the similarity, differences, transferability assessment and confidence note. It always carries the caveat that similarity does not establish a shared cause.

### CorrectiveAction, FollowUpEvidence, VerificationAssessment

`CorrectiveAction` holds the proposal, responsible role, deadline, success criteria, required verification evidence, status and AI-generated flag. It links to the finding that justifies it. `FollowUpEvidence` attaches subsequent records or statements. `VerificationAssessment` records the outcome, criterion-by-criterion result, unresolved gaps and review status.

### WorkflowExecution, ExecutionAttempt, ToolExecution

```text
Investigation
  └─ WorkflowExecution     one requested run of one workflow
       └─ ExecutionAttempt   1..n; holds input, output and error
            └─ ToolExecution   0..n, in order
```

- A **retry** adds an `ExecutionAttempt` with the next `attempt_number` (unique per execution). A finished attempt is never updated or deleted.
- A **re-run** requested after a human decision is a new `WorkflowExecution`.
- `WorkflowExecution.status` mirrors its latest attempt. Values: `queued`, `running`, `completed`, `failed`, `cancelled`. Waiting for a human is an investigation status, not an execution status.
- Output and errors are stored on the attempt. Findings, comparisons, actions and assessments are written, with `attempt_id`, only from a `completed` attempt whose `is_complete` is true or which a supervisor has overridden.
- The finding gate covers the findings of the latest analysis. The action gate covers every action drafted since that analysis and not superseded, so a revision run leaves the other drafts in place. Earlier records remain readable.

### HumanDecision, ClosureDecision, AuditEvent

Append-only records with actor, entity, decision/outcome, rationale, timestamp and investigation reference. They are the only mechanism for passing human gates.

### User and UserScope

Stored as `iss.app_user` (`user` is a reserved word in PostgreSQL) and `iss.user_scope`. All tables are in schema `iss`, which the Supabase Data API does not expose.

Demo users with roles `supervisor`, `reviewer` and `administrator`. No real personnel are represented. `User.id` is the Supabase Auth user ID.

The **role** says what a user may do; `UserScope` says where. Each scope row names exactly one of `lga_id` (every facility in that LGA) or `facility_id`.

| Role | Read | Write | Scope |
| --- | --- | --- | --- |
| `supervisor` | In scope | Create investigations, upload, decide, close | Required; none means no access |
| `reviewer` | In scope | Request more evidence, investigation or follow-up; return actions | Required; none means no access |
| `administrator` | All | Manage users and configuration; no human gates | Not required |

Records reach a facility through `facility_id`, directly or through their investigation or document. Enforcement is on the server:

1. Services check role and scope on every operation.
2. PostgreSQL row-level security repeats the scope. The backend connects as `iss_app`, which neither owns the tables nor bypasses RLS. Per transaction it switches to `authenticated` and sets `request.jwt.claims` and `request.jwt.claim.sub` to the verified token's `sub`, transaction-locally; no other token claim is used. Background runs use the requesting user's identity.
3. Storage buckets are private; the backend issues short-lived URLs after the same check.

#### Historical case sharing

| Data | Who can read it |
| --- | --- |
| Summary with `sharing_status = shared` | Any supervisor or reviewer with at least one scope, and administrators |
| Summary with `draft` or `withdrawn` | Only those with scope over the source facility, and administrators |
| `HistoricalCase`, `HistoricalCaseSource`, source documents, evidence, files | Only those with scope over the source facility, and administrators |

- A summary is **de-identified**: no facility or LGA name or ID, document ID, file name, quotation from a source, personnel name, role-holder identity or sensitive detail. It keeps `facility_type` and the supervision period. Its `reference` does not encode a facility.
- Only summaries marked `shared`, with who de-identified them and when, cross scope. In the prototype they are written and reviewed as seed data; there is no in-app publishing. Closing an investigation never publishes anything.
- Retrieval reads summaries only, so embeddings, model prompts, comparisons, tool references and errors contain no restricted content. Cross-scope retrieval cannot be filtered by facility or LGA.
- Authorised reviewers trace a comparison to the original through the case ID (`GET /historical-cases/{case_id}/source`). Anyone else receives `not_found`. Each access is an audit event.
- Row-level security enforces the table above, and backend services repeat it.

De-identification is weak in a population as small as the demonstration's: a reader could guess a facility from the details. It is not anonymisation and would need review before real data.

## 4. Lifecycle states

This section is the single definition of transitions. Values are listed in [workflows.schema.json](contracts/workflows.schema.json).

### Investigation status

| From | Event | To |
| --- | --- | --- |
| (new) | Created with objective and scope | `initiated` |
| `initiated` | Source documents linked | `evidence_collection` |
| `evidence_collection` | `evidence_analysis` started (needs indexed evidence) | `analysis` |
| `analysis` | Analysis completed | `finding_review` |
| `finding_review` | All findings decided, at least one confirmed; `historical_intelligence` started | `historical_review` |
| `finding_review` | No finding to confirm: none produced, or all rejected | `closure_review` |
| `finding_review` | Decision `request_more_evidence` | `evidence_collection` |
| `finding_review` | Decision `request_further_investigation` | `analysis` |
| `historical_review` | Comparisons recorded (possibly none found); `corrective_action` started | `action_proposal` |
| `action_proposal` | Drafts created | `action_approval` |
| `action_approval` | All actions decided, at least one approved | `action_in_progress` |
| `action_approval` | All decided, none approved, none returned | `closure_review` |
| `action_approval` | Decision `return_for_revision` | `action_proposal` |
| `action_approval` | Decision `request_more_evidence` | `evidence_collection` |
| `action_approval` | Decision `request_further_investigation` | `analysis` |
| `action_in_progress` | `verification` started (follow-up optional, see below) | `verification` |
| `verification` | Assessments created | `closure_review` |
| `closure_review` | Decision `request_more_follow_up`, or closure `keep_open` | `action_in_progress` |
| `closure_review` | `ClosureDecision` with outcome | `closed` |
| Any non-terminal except `paused` | Pause, or a workflow exhausts its attempts | `paused` |
| `paused` | Resume | value of `paused_from_status` |
| Any non-terminal | Cancel with reason | `cancelled` |

`closed` and `cancelled` are terminal.

**Where a workflow may start.** From the status that leads into its stage, or again from the stage itself (after a failure, or a decision that sent the investigation back): `evidence_analysis` from `evidence_collection` or `analysis`; `historical_intelligence` from `finding_review` or `historical_review`; `corrective_action` from `historical_review` or `action_proposal`; `verification` from `action_in_progress` or `verification`.

**Pause and resume.** Pausing stores the current status in `paused_from_status` and cancels any queued or running attempt; a late result is discarded. While paused, no workflow starts and no decision is accepted. Resume restores the stored status and clears the field. It does not restart a workflow: the supervisor retries, which creates a new attempt.

**Failure.** Retryable errors are retried automatically, up to three attempts per execution, with backoff. Each is a separate attempt. When attempts are exhausted or the error is not retryable, the execution is `failed` and the investigation is paused with the reason. Attempts found `running` after a backend restart are marked `failed` (`interrupted`).

**Closing.** Outcome `no_action_required` needs no approved action. Any other outcome needs an accepted assessment for every approved action, and `resolved` needs all of them to be `resolved`.

### Human gate decisions

| Gate | Decision | Effect on the record |
| --- | --- | --- |
| Finding | `confirm` (supervisor) | `confirmed`. An `ai_hypothesis` also needs a `supports` link and becomes `confirmed_finding`; so may `potential_risk` and `unverified_claim` |
| Finding | `reject` (supervisor) | `rejected`; excluded from later stages |
| Finding | `request_more_evidence` | `more_evidence_requested` |
| Finding | `request_further_investigation` | `further_investigation_requested`; the rationale is passed to the next run |
| Action | `approve` (supervisor) | `approved` |
| Action | `modify_and_approve` (supervisor) | Original becomes `returned`; a new `approved` record supersedes it with the edits |
| Action | `reject` (supervisor) | `rejected` |
| Action | `return_for_revision` | `returned`; a revision is a new record with `supersedes_id` |
| Action | `request_more_evidence`, `request_further_investigation` | `returned` |
| Assessment | `accept` (supervisor) | `accepted` |
| Assessment | `request_more_follow_up` | `more_follow_up_requested` |

Each decision appends a `HumanDecision`. Sending an investigation back never changes earlier decisions or records; the next run produces new ones for review.

**Finding review, as implemented** (`POST /findings/{finding_id}/decisions`):

- Decisions are accepted only while the investigation is `finding_review`, and only on findings of the current analysis run (its latest complete attempt). Findings of earlier runs are history.
- `confirm` and `reject` are the supervisor's. A reviewer in scope may `request_more_evidence`. Every decision needs a rationale of at least 10 characters.
- `confirmed` and `rejected` are final for that run. `more_evidence_requested` stays unresolved: it may later be confirmed or rejected, and each decision is kept in order. Repeating an open request is a `conflict`.
- Review ends when no current finding is `pending`. Any open evidence request then returns the investigation to `evidence_collection`, for records to be linked and the analysis run again. A review that confirmed nothing moves it to `closure_review`. Otherwise the investigation stays in `finding_review`, and historical comparison may start on the confirmed findings.
- `request_further_investigation` is in the vocabulary but not accepted yet; it arrives with the orchestrator.

**Corrective action drafting, as implemented** (`corrective_action` workflow, `GET /investigations/{id}/actions`, `GET /actions/{id}`):

- Needs every current finding decided, at least one confirmed, and a completed historical comparison (finding nothing counts).
- One draft per confirmed finding in mock mode (`drafts-v1` templates, not an AI model). Each records its rationale, the finding's evidence link ids, the comparison ids used, and the attempt that produced it.
- Drafts are `proposed` and `is_ai_generated`; the investigation moves to `action_approval`. Nothing approves them: approval decisions are not built yet.

### Corrective action status

`proposed → awaiting_approval → approved / returned / rejected`, then `approved → in_progress → awaiting_verification → verified / unresolved`.

`in_progress` is set when the investigation enters `action_in_progress`; `awaiting_verification` when follow-up is attached. Accepting an assessment sets `verified` for `resolved`, `unresolved` for `partially_resolved` or `unresolved`, and leaves the status unchanged for `insufficient_evidence`.

### Verification outcome

`resolved`, `partially_resolved`, `unresolved`, `insufficient_evidence`. The last means follow-up evidence is absent or cannot test the criteria; it is not silently treated as failure or success.

## 5. Evidence classification model

One vocabulary for how a record may be presented. `Finding.classification` takes only the first seven values. The last three label other records (case comparisons, draft actions and accepted assessments) and are never finding classifications.

| Classification | Meaning |
| --- | --- |
| `confirmed_finding` | Supported by extracted evidence and reviewed by a human |
| `contradictory_evidence` | Evidence conflicts with the statement or with another record |
| `missing_evidence` | Expected evidence is absent |
| `incomplete_evidence` | Evidence exists but is insufficient to conclude |
| `unverified_claim` | A claim present in a record but not independently verified |
| `potential_risk` | Plausible risk indicated by evidence, not yet confirmed |
| `ai_hypothesis` | AI-generated hypothesis awaiting review and support |
| `historical_similarity` | Similarity to a historical case, not proof of shared cause |
| `proposed_corrective_action` | Draft action, not approved |
| `verified_intervention_outcome` | Outcome supported by follow-up evidence and human acceptance |

Promotion rules: `ai_hypothesis` → `confirmed_finding` requires both supporting evidence links and a human decision; `historical_similarity` never becomes current-case evidence; `proposed_corrective_action` becomes active only through approval; `verified_intervention_outcome` requires a verification assessment and human closure.

## 6. Constraints and integrity

- Every `Finding` belongs to exactly one `Investigation` and has at least one `EvidenceLink`; every `confirmed_finding` has at least one supporting link.
- Corrective actions come only from findings with review status `confirmed`.
- Every `CorrectiveAction` links to a finding and inherits its investigation.
- No `CorrectiveAction` may enter `in_progress` without an approving `HumanDecision`.
- No `VerificationAssessment` may be written without an approved action. Without follow-up evidence its outcome must be `insufficient_evidence`.
- No `ClosureDecision` may be written while a required human gate is unsatisfied.
- `AuditEvent` rows are INSERT-only at the application and database policy level.
- Foreign keys and status enums are enforced in PostgreSQL, not only in application code.
- Row-level security scopes records by facility/LGA and role; service-level checks repeat the policy.
- `EXECUTION_ATTEMPT` is unique on (`execution_id`, `attempt_number`); finished attempts are immutable.

## 7. Historical similarity retrieval

| Aspect | Rule |
| --- | --- |
| Embedded content | Shared summaries: `issue_category`, `issue_summary`, `context`, `contributing_factors`. Intervention and outcome are **not** embedded, so success does not drive retrieval. Evidence items: `extracted_text` |
| Storage | pgvector columns on `HistoricalCaseSummary` and `EvidenceItem`, with provider, model, version, content hash and time |
| Provider | OpenRouter `thenlper/gte-base`; see [configuration](configuration.md#3-ai-provider). The mock uses provider and model `mock` |
| Dimension | One fixed `vector(768)` for both; another size is a schema change |
| Input limit | The model reads at most 512 tokens. Longer input is rejected, never silently truncated: extraction splits evidence into short passages and summaries stay concise |
| Compatibility | Compare only rows whose `embedding_provider`, `embedding_model` and `embedding_version` match the query |
| Query | The confirmed finding's statement |
| Filters first | `sharing_status = shared` (or in scope); `period` earlier than the investigation's; exclude the investigation's own records; optional `issue_category` |
| Ranking | Cosine similarity, highest first; default top 5 with minimum 0.5, to be tuned against the dataset. Exact search, with no vector index at this scale |
| Traceability | Each comparison stores the case, finding, attempt and score; the restricted record links to source documents |

**Re-embedding.** `embedding_version` is our own number for the input recipe; raise it when the embedded fields or preprocessing change. When the configured provider, model or version differs from a row's, or its content hash no longer matches, the row is stale and is excluded from search. A backfill recomputes stale rows before the new configuration is used, and retrieval reports any that remain as a limitation. A model with another dimension needs a migration: add a column, backfill, switch, drop the old one.

No match is a valid result and is reported as a limitation. Similarity never establishes a shared cause or predicts that an intervention will succeed.

## 8. Demonstration seed plan

All records are synthetic and flagged `is_synthetic = true`. The facilities, periods and scenarios are specified in [synthetic dataset](synthetic-dataset.md).

- **5 fictional PHCs** across **3 fictional LGAs**, with distinct names that do not resemble real facilities.
- **Multiple supervision periods** for at least one PHC to support longitudinal comparison.
- **A recurring issue** appearing across periods and facilities.
- **A contradictory report** that closes an issue earlier evidence suggests is unresolved.
- **Missing or incomplete evidence** on at least one finding.
- **A similar historical case** at another PHC with context, intervention and documented outcome.
- **A previous corrective intervention** attached to that historical case.
- **A documented follow-up outcome** for that intervention.
- **A new investigation awaiting a corrective-action decision** so the demo ends at a human gate.

Seed data will live in `supabase/seed/`; generator logic in `data/generator/`; synthetic source documents, manifests and expected results under `data/synthetic/`. Expected results support evaluation of classification, traceability and gating.

No real Kwara State statistics, government records, patient records or personal data are used. DHIS2 and KoboToolbox are possible future integrations only.
