# Implementation Roadmap

**Status: planned.** This roadmap prioritises one coherent, working end-to-end demonstration of the investigative lifecycle over disconnected features. It is not a record of completed work.

## 1. Sequencing principle

Deliver a thin but complete path: **start an investigation → ingest evidence → analyse → human finding review → compare history → draft an action → human approval → follow-up evidence → verification → human closure**. Every phase must make that path more real, not add a standalone feature that cannot be demonstrated.

The Investigation Workbench is the centrepiece; the Overview and other workspaces are built around it.

## 2. Phases

### Phase 1 — Architecture and technical specifications (core)

- Finalise architecture, data model, workflow contracts and decision records.
- Agree naming, status vocabularies and evidence classification across docs and code.
- Define [API contracts and typed workflow input/output schemas](contracts/README.md).
- Specify the [synthetic demonstration dataset](synthetic-dataset.md).
- Exit criteria: documentation is internally consistent; an implementer can build from it without reconstructing the product vision.

### Phase 2 — Database and persistent investigation foundations (core)

- Supabase PostgreSQL schema, constraints, enums and indexes; pgvector enabled.
- Tables for investigations, evidence, findings, comparisons, historical cases, executions and attempts, actions, verification and human decisions.
- Row-level security (including restricted historical records and shared summaries), user scope assignments and seeded demo users.
- Configure the project from local environment variables ([configuration](configuration.md)).
- Backend persistence and lifecycle transition service, with no UI.
- Write the synthetic source documents, manifests, expected results and seed records, including historical cases.
- Append-only audit events and migration baseline.
- Exit criteria: an investigation can be created, linked to facilities and evidence, paused, resumed, cancelled and closed through documented state transitions, verified by backend and database tests; the synthetic documents and seed records exist.

### Phases 3–4 — Evidence and intelligence engine (core, merged)

Phases 3 and 4 are delivered together as one capability. Later phases keep their numbers. Depends on Phase 2.

- Synthetic source documents (text-based PDF, DOCX and XLSX) generated from the [dataset specification](synthetic-dataset.md).
- Upload and ingestion API: file checks, private Storage under `<facility_id>/…` enforced by Storage policies with the user's own token, extraction into `EvidenceItem` records with location, method, status, confidence and structured observations.
- Human review API for extracted evidence (verify, flag, correct by superseding).
- Provider interface for language models and embeddings: OpenRouter adapters and deterministic mock adapters, with every stored output labelled by provider and model.
- Embeddings (`vector(768)`) for evidence and shared historical summaries; semantic retrieval within scope; historical retrieval over shared, de-identified summaries only.
- Workflow A (evidence analysis): contradictions, missing evidence, unverified claims and recurrence, persisted as findings with evidence links.
- Workflow B (historical intelligence): comparisons with differences, previous intervention, transferability and the causation caveat.
- Exit criteria: the seeded dataset is ingested; both workflows produce schema-valid, evidence-linked, persisted outputs in tests; cross-facility retrieval exposes only shared summaries; the causation caveat is enforced.

### Phase 5 — Orchestrated investigation, action drafting and human review (core)

Backend only. Depends on Phases 2 and 3–4.

- Investigation Orchestrator with stage dependencies, attempts, retries and persisted execution history.
- Workflows A and B wired in.
- Workflow C (Corrective Action) producing drafts with owners, deadlines, criteria and verification requirements.
- Finding and action gates, with their decision, pause, resume, cancel and execution APIs.
- Exit criteria: API tests take a seeded investigation from analysis to an approved or rejected action, trace a finding to exact source evidence, and show that no gate can be bypassed.

### Phase 6 — Frontend integration and evidence visualisation (core)

Depends on Phases 3–4 and 5. Has two parts, in order.

- **6a, application foundation:** React/Vite/TypeScript app with React Router, sign-in and a typed API client generated from the contract; Astryx applied through semantic tokens and themes.
- **6b, Investigation Workbench and workspaces:** findings, evidence inspection, comparisons, workflow activity, timeline, actions and review controls, with the Workbench as the primary route; Overview, Investigations, Evidence Library, Historical Intelligence and Corrective Actions.
- Interactive evidence relationship graph with a text-equivalent connection index.
- Responsive layouts and accessible interaction states.
- Exit criteria: from investigation creation to action approval and follow-up upload is usable in the UI at desktop and mobile widths; no fabricated data is shown.

### Phase 7 — Follow-up verification, evaluation and demonstration (core)

Depends on Phases 5 and 6.

- Workflow D (Verification) with follow-up evidence and criterion-by-criterion assessment.
- Human assessment acceptance and closure decision, with preserved investigation history.
- Verification and Reports workspaces: trends, comparisons, action performance, verification outcomes and evidence completeness.
- Evaluation scenarios run against the expected results; end-to-end scripted demonstration.
- Exit criteria: the full lifecycle is usable in the UI; the demo covers a recurring issue, a contradictory report, missing evidence, a historical precedent, a previous intervention, a follow-up outcome and a new investigation awaiting a decision.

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
| **Core prototype requirement** | Needed for the end-to-end demonstration; phases 1, 2, 3–4, 5, 6 and 7 above. |
| **Important enhancement** | Improves quality but can follow a working demo. |
| **Production-oriented future work** | Not part of the hackathon prototype. |

## 6. Relationship to the investigative lifecycle

| Lifecycle stage | Phase(s) |
| --- | --- |
| Investigation initiation | 2, 6 |
| Evidence ingestion and extraction | 3–4 |
| Evidence analysis | 3–4, 5 |
| Human finding review | 5, 6 |
| Historical intelligence | 3–4, 5 |
| Corrective action development | 5 |
| Human action approval | 5, 6 |
| Follow-up verification | 7 |
| Human closure | 2, 7 |

## 7. Current state

Phases 1, 2 and 3–4 are complete. Milestone 1 of Phase 6 (frontend foundation and Investigation Workbench) has also been built, ahead of Phase 5, because the existing API already supported it. The frontend has sign-in, Overview, Investigations, New Investigation, the Workbench and the Evidence Library. It runs and starts workflows against the API with persisted data. Human finding review (confirm, reject, request more evidence, with reasons, history and audit) is implemented end to end, from the Phase 5 gate work. Corrective action proposals (Workflow C drafts) are generated and displayed; their approval, verification, closure reports and uploads from the interface wait for the rest of Phase 5 and Phase 6. Model output is mocked until an OpenRouter key and model are set. Real Supabase sign-in and Storage are untested until `SUPABASE_URL` and the publishable key are set; a local sign-in emulator stands in for development.
