# Data Model

**Status: planned.** This document defines the intended entities, fields, relationships, constraints and lifecycle states. No migration or schema has been created yet; `supabase/migrations/` currently contains only a placeholder.

## 1. Modelling principles

- The **Investigation** is the aggregate root. Evidence, findings, comparisons, actions, verification and decisions hang off it.
- **Evidence items** are immutable extracts with provenance; corrections are new records with a `supersedes` link, not overwritten text.
- **Human decisions** and **audit events** are append-only.
- A **draft** AI output and its **approved** counterpart are distinct records or distinct states; an AI output never silently becomes authoritative.
- Historical cases are indexed separately from current evidence and explicitly labelled.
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
  HISTORICAL_CASE ||--o{ CASE_COMPARISON : compared_as
  INVESTIGATION ||--o{ WORKFLOW_EXECUTION : records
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
  }
  INVESTIGATION {
    uuid id PK
    uuid facility_id FK
    uuid lga_id FK
    string reference
    text objective
    string supervision_period
    string status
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
    string classification
    text statement
    text why_it_matters
    text next_step
    string is_ai_generated
    string human_review_status
  }
  EVIDENCE_LINK {
    uuid id PK
    uuid finding_id FK
    uuid evidence_item_id FK
    string role
    text rationale
  }
  HISTORICAL_CASE {
    uuid id PK
    uuid facility_id FK
    string reference
    string issue_summary
    string period
    text intervention
    text documented_outcome
    boolean is_synthetic
  }
  CASE_COMPARISON {
    uuid id PK
    uuid investigation_id FK
    uuid historical_case_id FK
    text similarity
    text differences
    text transferability_assessment
    string similarity_confidence
  }
  WORKFLOW_EXECUTION {
    uuid id PK
    uuid investigation_id FK
    string workflow_name
    string stage
    string status
    string attempt
    jsonb input_refs
    jsonb output_refs
    jsonb tools_invoked
    text error
    timestamptz started_at
    timestamptz finished_at
  }
  CORRECTIVE_ACTION {
    uuid id PK
    uuid investigation_id FK
    uuid finding_id FK
    text proposed_action
    string responsible_role
    date deadline
    text success_criteria
    text required_verification_evidence
    string status
    boolean is_ai_generated
  }
  FOLLOW_UP_EVIDENCE {
    uuid id PK
    uuid corrective_action_id FK
    string source_reference
    text summary
    timestamptz recorded_at
  }
  VERIFICATION_ASSESSMENT {
    uuid id PK
    uuid corrective_action_id FK
    string outcome
    text criteria_by_criteria_result
    text unresolved_gaps
    string is_ai_generated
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
```

## 3. Core entities

### Investigation (aggregate root)

| Field | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | Internal key |
| `reference` | text, unique | Human-facing ID |
| `facility_id`, `lga_id` | uuid FK | Scope |
| `objective` | text | Investigation question supplied by supervisor |
| `supervision_period` | text | Period under review |
| `status` | enum | See lifecycle below |
| `created_by` | uuid FK | Supervisor |
| `opened_at`, `closed_at` | timestamptz | Timing |

Constraints: exactly one facility and LGA; objective required; closing requires a `ClosureDecision`. An investigation is never deleted; it is closed and preserved.

### SourceDocument and EvidenceItem

`SourceDocument` records the uploaded file, its facility, document type, supervision period, storage path, processing status (`queued`, `extracting`, `structuring`, `needs_review`, `indexed`, `failed`) and review status (`unverified`, `edited_needs_confirmation`, `human_verified`, `flagged`).

`EvidenceItem` records the extracted observation, its source document, location reference (page, cell or passage), extraction status, confidence, human review status and optional embedding. Extraction confidence describes extraction quality, never truth. Corrections create a new item with `supersedes_id`.

### Finding and EvidenceLink

`Finding` holds a classified statement, why it matters, a next step and provenance flags (`is_ai_generated`, `human_review_status`). `EvidenceLink` is explicit about the relationship: `supports`, `contradicts`, `missing` or `incomplete`. A finding with no supporting link cannot be classified as confirmed.

### HistoricalCase and CaseComparison

`HistoricalCase` indexes a past issue, intervention and documented outcome from another facility/period. `CaseComparison` attaches a case to an investigation with similarity, differences, transferability assessment and a similarity confidence note. The comparison always carries the caveat that similarity does not establish a shared cause.

### CorrectiveAction, FollowUpEvidence, VerificationAssessment

`CorrectiveAction` holds the proposal, responsible role, deadline, success criteria, required verification evidence, status and AI-generated flag. It links to the finding that justifies it. `FollowUpEvidence` attaches subsequent records or statements. `VerificationAssessment` records the outcome, criterion-by-criterion result, unresolved gaps and review status.

### WorkflowExecution

One row per workflow stage execution, with workflow name, stage, status, attempt, input/output references, tools invoked, error and timestamps. It is the execution history shown in the Workbench's agent activity panel.

### HumanDecision, ClosureDecision, AuditEvent

Append-only records with actor, entity, decision/outcome, rationale, timestamp and investigation reference. They are the only mechanism for passing human gates.

### User

Demo users with roles `supervisor`, `reviewer` and `administrator`. No real personnel are represented.

## 4. Lifecycle states

### Investigation status

| Status | Meaning | Next transitions |
| --- | --- | --- |
| `initiated` | Created with objective and scope | `evidence_collection`, `paused` |
| `evidence_collection` | Source records linked and being extracted | `analysis`, `paused` |
| `analysis` | Evidence analysis workflow running or complete | `historical_review`, `paused` |
| `historical_review` | Historical comparisons in progress | `action_proposal`, `paused` |
| `action_proposal` | Draft actions prepared | `human_review`, `paused` |
| `human_review` | Awaiting supervisor decision | `action_in_progress`, `analysis`, `closed`, `paused` |
| `action_in_progress` | Approved actions being implemented | `verification`, `paused` |
| `verification` | Follow-up evidence under assessment | `human_review`, `closed`, `paused` |
| `closed` | Final human closure recorded | terminal |
| `paused` / `cancelled` | Awaiting input or ended with reason | resume to prior state / terminal |

### Corrective action status

`proposed → awaiting_approval → approved / returned / rejected → in_progress → awaiting_verification → verified / unresolved`. Returned proposals may be revised and re-submitted; a rejected proposal cannot proceed without a new proposal record.

### Verification outcome

`resolved`, `partially_resolved`, `unresolved`, `insufficient_evidence`. The last means follow-up evidence could not adequately test the criteria; it is not silently treated as failure or success.

### Workflow execution status

`queued`, `running`, `awaiting_human_review`, `completed`, `failed`, `cancelled`. Retries create a new attempt number on the same execution record.

## 5. Evidence classification model

Used consistently by findings, evidence links, verification assessments and API responses:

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

- Every `Finding` belongs to exactly one `Investigation`; every confirmed finding has at least one supporting `EvidenceLink`.
- Every `CorrectiveAction` links to a finding and inherits its investigation.
- No `CorrectiveAction` may enter `in_progress` without an approving `HumanDecision`.
- No `VerificationAssessment` may be written unless an approved action and follow-up evidence exist.
- No `ClosureDecision` may be written while a required human gate is unsatisfied.
- `AuditEvent` rows are INSERT-only at the application and database policy level.
- Foreign keys and status enums are enforced in PostgreSQL, not only in application code.
- Row-level security scopes records by facility/LGA and role; service-level checks repeat the policy.

## 7. Demonstration seed plan

All records are synthetic and flagged `is_synthetic = true`.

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
