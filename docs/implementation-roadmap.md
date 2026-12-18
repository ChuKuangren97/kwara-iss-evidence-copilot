# Implementation Roadmap

**Status: planned.** This roadmap prioritises one coherent, working end-to-end demonstration of the investigative lifecycle over disconnected features. It is not a record of completed work.

## 1. Sequencing principle

Deliver a thin but complete path: **start an investigation → ingest evidence → analyse → compare history → draft an action → human approval → follow-up evidence → verification → human closure**. Every phase must make that path more real, not add a standalone feature that cannot be demonstrated.

The Investigation Workbench is the centrepiece; the Overview and other workspaces are built around it.

## 2. Phases

### Phase 1 — Architecture and technical specifications (core)

- Finalise architecture, data model, workflow contracts and decision records.
- Agree naming, status vocabularies and evidence classification across docs and code.
- Define API contracts and typed workflow input/output schemas.
- Exit criteria: documentation is internally consistent; an implementer can build from it without reconstructing the product vision.

### Phase 2 — Database and persistent investigation foundations (core)

- Supabase PostgreSQL schema, constraints, enums and indexes; pgvector enabled.
- Tables for investigations, evidence, findings, comparisons, actions, verification and human decisions.
- Row-level security and seeded demo users.
- Append-only audit events and migration baseline.
- Exit criteria: an investigation can be created, linked to facilities and evidence, paused, resumed and closed through documented state transitions.

### Phase 3 — Document ingestion and source-linked extraction (core)

- Upload and storage flow for synthetic ISS documents.
- Extract observations with `SourceDocument`/`EvidenceItem` records, location references, extraction status and confidence.
- Human review states for extracted fields.
- Evidence Library read views and source inspection.
- Exit criteria: a synthetic document becomes searchable evidence items with intact provenance.

### Phase 4 — Evidence retrieval, discrepancy detection and historical intelligence (core)

- Embedding-based retrieval and deterministic evidence filters.
- `evidence.compare` producing contradiction, missing and incomplete evidence links.
- Historical case index, retrieval and comparison with differences and transferability notes.
- Dedupe for near-duplicate evidence and cases.
- Exit criteria: the analysis and historical workflows produce typed, source-linked outputs; the causation caveat is enforced.

### Phase 5 — Orchestrated investigation, action drafting and human review (core)

- Investigation Orchestrator with stage dependencies, retries and persisted execution history.
- Workflow A (Investigation & Evidence Analysis) and Workflow B (Historical Intelligence) wired in.
- Workflow C (Corrective Action) producing drafts with owners, deadlines, criteria and verification requirements.
- Human decision gates for findings and actions; approval/modify/reject/return flows.
- Investigation Workbench: findings, evidence inspection, graph, comparisons, workflow activity, timeline, actions and controls.
- Exit criteria: a supervisor can move from a finding to exact source evidence and approve or reject a draft action; no gate can be bypassed.

### Phase 6 — Frontend integration and evidence visualisation (core)

- React/Vite/TypeScript app with React Router and typed API client; Astryx design system applied through semantic tokens and themes.
- Seven workspaces with the Investigation Workbench as the primary route.
- Interactive evidence relationship graph with a text-equivalent connection index.
- Responsive layouts and accessible interaction states.
- Exit criteria: the full lifecycle is usable in the UI at desktop and mobile widths; no fabricated data is shown.

### Phase 7 — Follow-up verification, evaluation and demonstration (core)

- Workflow D (Verification) with follow-up evidence and criterion-by-criterion assessment.
- Human closure decision and preserved investigation history.
- Reports: trends, comparisons, action performance, verification outcomes and evidence completeness.
- Evaluation scenarios and expected outputs; end-to-end scripted demonstration.
- Exit criteria: the demo covers a recurring issue, a contradictory report, missing evidence, a historical precedent, a previous intervention, a follow-up outcome and a new investigation awaiting a decision.

## 3. Important enhancements

These strengthen the prototype but do not block the core demonstration:

- Polished Overview with operational queues, trends and agent activity.
- richer graph interactions: filters, zoom, node inspector and minimap.
- Search across documents, findings, facilities and cases, including a `/` shortcut.
- Refined theme work: light/dark modes, density tokens and consistent data-visualisation patterns.
- Expanded evaluation suite covering failure and conflict paths.
- Exportable investigation summary for demonstration handouts.

## 4. Production-oriented future work

Explicitly out of scope for the hackathon:

- Durable distributed task queues and separate worker services.
- Live DHIS2, KoboToolbox or government system integrations.
- Production SSO, multi-tenant isolation and real personnel accounts.
- OCR at scale and large-document pipelines.
- Model fine-tuning, evaluation harnesses for live providers and cost controls.
- Deployment automation beyond a single demonstration environment.

## 5. Status categories

| Category | Meaning |
| --- | --- |
| **Core prototype requirement** | Needed for the end-to-end demonstration; phases 1–7 above. |
| **Important enhancement** | Improves quality but can follow a working demo. |
| **Production-oriented future work** | Not part of the hackathon prototype. |

## 6. Relationship to the investigative lifecycle

| Lifecycle stage | Phase(s) |
| --- | --- |
| Investigation initiation | 2, 6 |
| Evidence ingestion and extraction | 3 |
| Evidence analysis | 4, 5 |
| Historical intelligence | 4, 5 |
| Corrective action development | 5 |
| Human review and approval | 5, 6 |
| Follow-up verification | 7 |
| Human closure | 2, 7 |

## 7. Current state

No phase has been started. The repository contains only the scaffold, licence and documentation. No implementation, dependency installation, migration, generated data or test result exists to report.
