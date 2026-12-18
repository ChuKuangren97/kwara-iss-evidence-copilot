# System Architecture

**Status: planned.** This document describes the intended architecture of ISS Evidence & Action Copilot. No application code, database schema or AI workflow has been implemented yet. It is the technical blueprint for implementation.

## 1. System overview

The product is an AI-centred investigative intelligence platform. The Investigation Workbench is the primary user experience; the Overview and other workspaces exist to support investigations. The central architectural commitment is a **persistent investigation** that connects evidence, findings, historical cases, actions, follow-up evidence, verification assessments and human decisions.

Design principles:

1. **Evidence traceability is a storage requirement, not a UI feature.** Nothing is displayed as a finding without a reference to its evidence.
2. **The orchestrator owns state; workflows own reasoning stages.** Specialised workflows have typed inputs and outputs, not open-ended conversations.
3. **Human gates are explicit and recorded.** Finding review, action approval, rejection, modification and closure are state transitions with an actor, rationale and timestamp.
4. **Observability without private reasoning.** Record stage status, tools, source references, structured outputs, errors and retries; never expose private model chain-of-thought.
5. **Modular monolith.** Clear module boundaries inside one backend and one orchestration layer; no microservices for the prototype.
6. **Degrade honestly.** Missing evidence, failed workflows and conflicting results are surfaced as limitations.

## 2. High-level architecture

```mermaid
flowchart TB
  subgraph CLIENT["Frontend - React, Vite, TypeScript, Astryx"]
    WORKSPACES["Workspaces: Overview, Investigations, Evidence Library, Historical Intelligence, Corrective Actions, Verification, Reports"]
    WORKBENCH["Investigation Workbench - findings, evidence graph, history, decisions"]
    APICLIENT["Typed API client and server-state cache"]
    WORKSPACES --> WORKBENCH
    WORKSPACES --> APICLIENT
    WORKBENCH --> APICLIENT
  end

  subgraph BACKEND["Backend - FastAPI modular monolith"]
    ROUTERS["API v1 routers and Pydantic schemas"]
    SERVICES["Application services: investigations, evidence, documents, facilities, actions, verification"]
    RBAC["Authentication and role-based permissions"]
    AUDIT["Append-only audit log"]
    ROUTERS --> SERVICES
    ROUTERS --> RBAC
    SERVICES --> AUDIT
  end

  subgraph ORCHLAYER["AI orchestration layer - ai/"]
    ORCHESTRATOR["Investigation Orchestrator: state, dependencies, gates, retries"]
    WFA["Workflow A: Investigation & Evidence Analysis"]
    WFB["Workflow B: Historical Intelligence"]
    WFC["Workflow C: Corrective Action"]
    WFD["Workflow D: Verification"]
    TOOLS["Tool registry and model/provider abstraction"]
    ORCHESTRATOR --> WFA
    ORCHESTRATOR --> WFB
    ORCHESTRATOR --> WFC
    ORCHESTRATOR --> WFD
    WFA --> TOOLS
    WFB --> TOOLS
    WFC --> TOOLS
    WFD --> TOOLS
  end

  subgraph PERSISTENCE["Supabase persistence"]
    POSTGRES[("PostgreSQL with pgvector")]
    STORAGE[("Object storage for source documents")]
  end

  APICLIENT -->|"HTTPS JSON"| ROUTERS
  SERVICES -->|"run or resume"| ORCHESTRATOR
  SERVICES --> POSTGRES
  SERVICES --> STORAGE
  ORCHESTRATOR --> POSTGRES
  TOOLS --> POSTGRES
  TOOLS --> STORAGE
```

Component boundaries:

| Layer | Owns | Does not own |
| --- | --- | --- |
| `frontend/` | Presentation, interactions, investigation workspace UI, evidence graph, client-side validation | Business rules, authorisation decisions, evidence persistence |
| `backend/app/api/` | HTTP contract, request validation, serialisation | Orchestration logic, model calls |
| `backend/app/services/` | Application use cases, transaction coordination, human-gate enforcement | LLM prompting, direct UI concerns |
| `backend/app/repositories/` | Database queries and mapping | Business policy |
| `ai/agent/` | Orchestrator, workflow definitions, prompts, execution state | HTTP endpoints, direct UI access |
| `ai/tools/` | Deterministic operations over documents, evidence, cases and actions | Investigation state transitions |
| `supabase/` | Schema, constraints, indexes, RLS policies, seed data | Application behaviour |

## 3. Data flow

```mermaid
flowchart LR
  DOC["Uploaded ISS document"] --> INGEST["Ingestion and extraction"]
  INGEST --> EV["Evidence items with source references"]
  EV --> INV["Persistent investigation"]
  INV --> A["Evidence analysis and classified findings"]
  EV --> A
  A --> FG["Human finding review gate"]
  FG --> H["Historical case retrieval and comparison"]
  H --> C["Draft corrective actions with success criteria"]
  C --> GATE["Human review and approval gate"]
  GATE --> ACT["Approved action"]
  ACT --> FU["Follow-up evidence"]
  FU --> V["Verification assessment"]
  V --> CG["Human closure gate"]
  CG --> CLOSED["Closed investigation with preserved history"]
```

Steps:

1. A supervisor uploads source records; the backend stores the file and creates `SourceDocument` metadata.
2. Extraction tools produce `EvidenceItem` records with source spans, page/table references, extraction status and confidence.
3. The supervisor creates an `Investigation` scoped to a facility, LGA, supervision period and objective, and links source records.
4. The orchestrator runs evidence analysis, producing `Finding` and `EvidenceLink` records, and stops for human finding review. Only then does historical intelligence compare the confirmed findings, producing `CaseComparison` records.
5. The corrective-action workflow drafts `CorrectiveAction` proposals tied to findings; they remain drafts until a `HumanDecision` approves them.
6. Follow-up evidence is attached to the approved action; the verification workflow produces a `VerificationAssessment`.
7. A supervisor records the final `ClosureDecision`. All transitions append `AuditEvent` records.

## 4. AI orchestration

The **Investigation Orchestrator** is planned as a deterministic state machine in `ai/agent/`. It will be the only component allowed to start, resume, retry and finalise workflow runs. It will:

- Holds the investigation's workflow state and stage dependencies.
- Selects and invokes tools through a common tool interface.
- Passes typed structured outputs between workflows, storing references rather than ad-hoc text.
- Retries transient failures with bounded backoff; each retry is a new `ExecutionAttempt`.
- Consolidates findings and flags conflicting results for human attention.
- Enforces human approval gates: no proposal becomes approved, and no verification becomes closure, without a recorded human decision.
- Persists `WorkflowExecution`, `ExecutionAttempt` and `ToolExecution` history with status, inputs/outputs, timestamps and errors.
- Maintains traceability from every output back to source evidence.

Specialised workflows are documented in [AI workflows](ai-workflows.md). In short:

| Workflow | Stage | Produces |
| --- | --- | --- |
| Investigation & Evidence Analysis | Analysis | Classified `Finding` records and `EvidenceLink` records |
| Historical Intelligence | Historical review | `CaseComparison` records with similarity, differences and transferability notes |
| Corrective Action | Drafting | Draft `CorrectiveAction` records with criteria and verification requirements |
| Verification | Follow-up | `VerificationAssessment` with outcome and unresolved gaps |

```mermaid
sequenceDiagram
  participant S as Supervisor
  participant API as Backend API
  participant O as Investigation Orchestrator
  participant A as Analysis Workflow
  participant H as Historical Workflow
  participant C as Action Workflow
  participant V as Verification Workflow
  participant DB as PostgreSQL and Storage

  S->>API: Create investigation and link sources
  API->>DB: Persist Investigation
  S->>API: Start evidence analysis
  API->>O: Run
  O->>A: Analyse linked evidence
  A-->>O: Structured result
  O->>DB: Write findings and evidence links
  S->>API: Confirm or reject findings
  API->>DB: Record HumanDecision
  S->>API: Start historical intelligence
  O->>H: Compare confirmed findings with past cases
  H-->>O: Comparisons and transferability notes
  O->>DB: Write CaseComparison records
  S->>API: Start corrective action drafting
  O->>C: Draft from confirmed findings
  C-->>O: Draft actions
  O->>DB: Write CorrectiveAction records
  S->>API: Approve, modify, reject or return
  API->>DB: Record HumanDecision and update state
  S->>API: Attach follow-up evidence and start verification
  O->>V: Assess follow-up against criteria
  V-->>O: Assessment
  O->>DB: Write VerificationAssessment
  S->>API: Accept assessment and record closure
  API->>DB: Persist ClosureDecision and audit events
```

### Model and provider abstraction

`ai/agent/` defines a provider-neutral interface with structured-output and embedding operations. The initial hosted provider is OpenRouter for both, with `thenlper/gte-base` (768 dimensions) for embeddings; provider and models are [configuration](configuration.md). Adapters can target a hosted model provider or a deterministic mock. The mock adapter is the planned fallback for a reproducible hackathon demo; it does not replace evidence-backed outputs. Prompt construction and prompt versions live in `ai/agent/prompts/` so outputs can be reproduced and evaluated.

## 5. Persistent investigation state

An `Investigation` is a database entity, not a frontend state object or a chat transcript. It is addressed by a stable ID and retains all artefacts and decisions across sessions.

```mermaid
stateDiagram-v2
  [*] --> initiated
  initiated --> evidence_collection: Link sources
  evidence_collection --> analysis: Start analysis
  analysis --> finding_review: Findings created
  finding_review --> historical_review: Findings confirmed
  finding_review --> evidence_collection: More evidence
  finding_review --> analysis: Further investigation
  finding_review --> closure_review: Nothing confirmed
  historical_review --> action_proposal: Start drafting
  action_proposal --> action_approval: Drafts ready
  action_approval --> action_in_progress: Approved
  action_approval --> action_proposal: Returned
  action_approval --> evidence_collection: More evidence
  action_approval --> analysis: Further investigation
  action_approval --> closure_review: All rejected
  action_in_progress --> verification: Start verification
  verification --> closure_review: Assessment created
  closure_review --> action_in_progress: More follow-up or keep open
  closure_review --> closed: ClosureDecision
  closed --> [*]
```

Any non-terminal status can move to `paused` (and back to the stored `paused_from_status`) or to `cancelled`. The [data model](data-model.md#4-lifecycle-states) defines every transition and decision.

Resumability requirements:

- Each completed attempt keeps its typed output, so a resumed investigation continues from its stored status.
- Revisiting an earlier finding creates a new review event; it does not erase the earlier finding.
- Verification reuses the original findings, approved criteria and evidence links.

## 6. Evidence provenance and trust

Every `EvidenceItem` records its source document, extraction method, location reference (page, cell or passage), extraction status, confidence and human-review status. Every `Finding` links to evidence with a role: supports, contradicts, missing or incomplete.

Rules:

- An AI hypothesis remains classified as a hypothesis until a human reviews it and supporting evidence is attached.
- Conflicting evidence is surfaced as `contradictory_evidence`; it is never silently dropped.
- Historical case outcomes are stored separately from current-case evidence and labelled as historical similarity.
- Across facility and LGA scope, only de-identified case summaries are shared; see [historical sharing](data-model.md#historical-case-sharing).
- If no evidence is available for a claim, the system records `missing_evidence` or `incomplete_evidence` rather than generating support.
- Every proposed action links back to the findings and evidence that justify it.

The full classification model is in [data model](data-model.md).

## 7. Human approval gates

| Gate | Before | Allowed decisions | Recorded as |
| --- | --- | --- | --- |
| Finding review | Historical intelligence and action drafting | Confirm, reject, request more evidence, request further investigation | `HumanDecision` on a finding |
| Action approval | Draft action becomes active | Approve, modify and approve, reject, return for revision | `HumanDecision` on a `CorrectiveAction` |
| Verification acceptance | Assessment becomes closure input | Accept, request more follow-up | `HumanDecision` on an assessment |
| Closure | Investigation becomes closed | Close with outcome, keep open | `ClosureDecision` |

A supervisor may approve, modify or reject AI outputs and may request additional investigation or evidence at any gate. The orchestrator cannot pass a gate itself.

## 8. Error handling, retries and conflicts

- **Transient tool or provider failure:** bounded retry with exponential backoff; each try is a new `ExecutionAttempt`.
- **Persistent failure:** execution marked `failed`, investigation marked `paused`, and the gap shown in the Workbench with the failing stage and missing evidence.
- **Incomplete output:** stored as partial output with `is_complete = false`; downstream stages are blocked until completion or explicit human override.
- **Conflicting results:** orchestrator records both results, adds a conflict flag, and routes to human review rather than choosing silently.
- **Missing evidence:** analysis emits `missing_evidence` findings; historical intelligence states that transferability cannot be assessed.
- **Human intervention:** a human decision can override a workflow output, with actor, rationale and timestamp; the original output remains in history.

## 9. Authentication and permissions

Planned roles:

| Role | Typical permissions |
| --- | --- |
| Supervisor | Create investigations, review findings, approve actions, record closure |
| Reviewer | Inspect evidence and findings, request changes; no approval or closure |
| Administrator | Manage users, configuration and evaluation data |

Role decides what a user may do; facility and LGA assignments (`UserScope`) decide where. See [data model](data-model.md#user-and-userscope).

Authentication uses Supabase Auth. Access is enforced twice: row-level security in PostgreSQL and explicit checks in backend services. Role assignments, decisions and access to source documents are audit events. The prototype uses seeded demo users; no production identity provider is assumed.

## 10. Audit logging

`AuditEvent` is append-only and records actor, role, action, entity type and ID, investigation ID, timestamp, rationale where relevant and source references. It covers investigation creation, document ingestion, extraction, workflow starts/completions/failures/retries, human decisions, action status changes, verification assessments and closure. The Workbench investigation timeline is a projection of these events.

## 11. Deployment and environment

Prototype deployment (planned):

- Frontend built as static assets and hosted on a static host.
- Backend deployed as a single container running FastAPI; background workflow execution runs in-process with a durable database checkpoint, not a separate distributed queue.
- Supabase provides PostgreSQL, Storage and Auth as managed services.
- One shared demonstration environment; no Kubernetes or service mesh.

Future production work may introduce a durable task queue, separate worker processes, PrivateLink-style network controls and production SSO. These are explicitly out of scope for the hackathon.

Environment variables are listed in [configuration](configuration.md). A `.env.example` with empty values is added with the first application code. No secrets are committed.

## 12. Testing strategy

| Layer | Approach |
| --- | --- |
| Frontend | Vitest unit and component tests; key Workbench flows tested with a stubbed API |
| Backend | Pytest service and API tests; authorisation and gate tests; transaction rollback tests |
| Database | Supabase tests for constraints, RLS and seed integrity |
| AI workflows | Deterministic mock-provider tests; tool contract tests; scenario fixtures under `ai/evaluation/scenarios/` with `expected_outputs/` |
| End-to-end | One scripted demonstration: initiate → extract → analyse → compare → draft → approve → verify → close |

Evaluation checks evidence traceability, classification discipline, correct gating, honest handling of missing evidence and workflow failure behaviour — not just answer plausibility.

## 13. Status legend

- **Implemented**: repository scaffold, licence, documentation.
- **Planned prototype**: all product workspaces, API, schema, orchestrator, workflows, tools and synthetic dataset.
- **Planned simulation**: recorded tool events and a mock provider adapter for a reproducible demo.
- **Future integrations**: DHIS2, KoboToolbox, government systems, production SSO and large-scale OCR.

Related documents: [data model](data-model.md), [API and workflow contracts](contracts/README.md), [AI workflows](ai-workflows.md), [implementation roadmap](implementation-roadmap.md), [frontend design system](design/DESIGN_SYSTEM.md), [architecture decisions](decisions/ADR/).
