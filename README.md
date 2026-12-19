# ISS Evidence & Action Copilot

**AI-centred investigative intelligence for Integrated Supportive Supervision (ISS) in Kwara State primary healthcare.**

ISS Evidence & Action Copilot helps supervisors investigate reported issues in Primary Healthcare Centres (PHCs), examine supporting evidence, detect inconsistencies and missing information, compare cases across facilities and supervision periods, develop corrective actions, and assess whether follow-up evidence shows a verifiable improvement.

**Core principle:** Evidence drives investigation. Investigation drives action. Follow-up evidence drives verification.

> **Project status:** Phases 1, 2 and 3–4 are implemented: database, row-level security, investigation lifecycle, document ingestion and extraction, embeddings, evidence analysis and historical comparison, tested against a hosted Supabase project. Model output is **mocked** (deterministic rules, templates and a hashing embedder) until an OpenRouter key and model are configured. A frontend (Overview, Investigations, New Investigation, Investigation Workbench, Evidence Library and Historical Intelligence) runs against the API. Human finding review is implemented: a supervisor confirms or rejects each finding, or requests more evidence, with a required reason, and historical comparison stays locked until review is complete. Corrective action proposals are drafted from confirmed findings and shown with their evidence, unapproved. Orchestration, action approval and verification are **planned, not implemented**.

## Why this exists

Supervision of primary healthcare facilities generates records that are difficult to reason about at scale:

- Observations are scattered across visit reports, spreadsheets and documents with inconsistent structure.
- Recurring problems across facilities or successive supervision periods are hard to connect.
- Later reports may contradict earlier evidence, and reconciling them is manual work.
- Corrective actions are difficult to trace from an issue to the evidence that justified them and to the outcome that followed.
- An action marked *completed* is frequently treated as resolved without independent evidence of improvement.

The platform is being designed to replace that fragmentation with a persistent, evidence-linked investigation record.

## What the system is

A workspace for **investigative intelligence**, not a chatbot, a general-purpose AI assistant, a static analytics dashboard or a healthcare management system. AI workflows do the work of retrieving evidence, comparing records, surfacing historical precedents and drafting actions; supervisors examine, decide and close cases.

An investigation is a first-class, persistent entity. It keeps its objective, source records, findings, evidence links, historical comparisons, workflow execution history, proposed and approved actions, follow-up evidence, verification assessments and human decisions together for the life of the case. It can be paused, resumed and revisited without losing history.

### Investigative lifecycle

1. **Investigation initiation** — a supervisor selects a facility, supervision period, relevant ISS records and an objective; a persistent investigation is created.
2. **Evidence ingestion and extraction** — documents are processed into structured observations with source references and extraction status.
3. **Evidence analysis** — contradictions, discrepancies and missing or incomplete evidence are identified; findings are classified and linked to evidence.
4. **Human finding review** — supervisors confirm or reject findings, or request more evidence or investigation.
5. **Historical intelligence** — similar cases across facilities and LGAs are retrieved; context, contributing factors, prior interventions and documented outcomes are compared.
6. **Corrective action development** — specific proposals are drafted with responsible roles, deadlines, measurable success criteria and required verification evidence.
7. **Human action approval** — supervisors approve, modify, reject or return proposals; decisions are recorded.
8. **Implementation and follow-up** — approved actions are carried out and follow-up evidence is attached.
9. **Verification and human closure** — follow-up is assessed against the approved criteria; a supervisor makes the final closure decision and the complete history is preserved.

See [architecture documentation](docs/architecture.md) for the system design and [data model](docs/data-model.md) for the persistent entities and state transitions.

## How the AI works

A single **Investigation Orchestrator** manages investigation state, coordinates four specialised workflows, invokes tools, passes structured outputs between stages, handles failures and retries, enforces human approval gates and persists execution history. It is not a set of disconnected chatbots or independently acting agents.

| Specialised workflow | Responsibility |
| --- | --- |
| **Investigation & Evidence Analysis** | Extract observations, identify contradictions and gaps, classify findings, produce source-linked analysis. |
| **Historical Intelligence** | Retrieve and compare de-identified historical case summaries across facilities and LGAs, examine prior interventions and outcomes, assess transferability. |
| **Corrective Action** | Translate validated findings into draft actions with owners, deadlines, success criteria and verification requirements. |
| **Verification** | Retrieve follow-up evidence, compare it with approved criteria, assess progress and produce a verification assessment for human review. |

Execution is observable through workflow/stage status, tools invoked, source records used, structured inputs and outputs, timestamps, errors and retries. The system records concise decision summaries and evidence references — **private model chain-of-thought is never exposed**.

Full details: [AI workflows](docs/ai-workflows.md).

### Evidence and trust

Every important AI-generated finding carries a traceable relationship to its supporting evidence. The classification model distinguishes confirmed findings, contradictory evidence, missing or incomplete evidence, unverified claims, potential risks, AI hypotheses, historical similarities, proposed actions and verified intervention outcomes.

Two non-negotiable guardrails:

- **Similarity does not establish a shared cause.** A historical case is a reference, not proof of the same underlying cause, and a previously successful intervention is not automatically appropriate here.
- **Reported completion is not independent verification.** Verification requires follow-up evidence assessed against the approved criteria.

An AI-generated hypothesis cannot silently become a confirmed fact; historical outcomes are never presented as current-case evidence; and unavailable evidence is reported as a limitation rather than invented.

## Functional workspaces

| Workspace | Purpose |
| --- | --- |
| **Overview** | Operational intelligence: active investigations, unresolved issues, pending approvals, verified resolutions, trends, facility/LGA comparisons, critical findings, historical precedents, verification queue and agent activity. |
| **Investigations** | Investigation list, filtering and creation; status and history for each case. |
| **Investigation Workbench** | The **centrepiece**: context, classified findings, evidence inspection, interactive evidence relationship graph, historical comparisons, workflow activity, source references, timeline, draft actions and human review controls. A supervisor can move from any finding to its exact source evidence. |
| **Evidence Library** | Uploaded records and extracted observations with metadata, search, filtering, source inspection and links to related findings and investigations. |
| **Historical Intelligence** | Case retrieval, cross-facility comparison, previous interventions and outcomes, similarity and transferability assessments. |
| **Corrective Actions** | Draft proposals, approval and modification, roles and deadlines, success criteria, progress tracking and verification requirements. |
| **Verification** | Follow-up evidence, comparison with the original issue and approved action, verification assessments, unresolved gaps and human closure decisions. |
| **Reports** | Issue trends, facility/LGA comparisons, recurring problems, action performance, verification outcomes and evidence completeness. |

The Overview is a substantial workspace, but it supports the investigation rather than replacing it.

## Technology architecture

**Planned** stack; nothing below is installed or running in this repository.

- **Frontend:** React, Vite, TypeScript, React Router, TanStack Query for server state, and **Astryx** as the design-system/component direction.
- **Backend:** Python, FastAPI and Pydantic in a modular monolith; asynchronous in-process job execution for the prototype.
- **Database and persistence:** Supabase PostgreSQL with pgvector for similarity retrieval, Supabase Storage for source documents, versioned SQL migrations in `supabase/migrations/` applied by a small runner, and psycopg for queries.
- **AI orchestration:** an explicit Python state-machine orchestrator in `ai/`, a tool registry and a model/provider abstraction: OpenRouter for the language model and embeddings, plus a deterministic mock adapter.
- **Document processing:** PyMuPDF, python-docx, openpyxl and optional OCR tooling.
- **Evidence visualisation:** React Flow / XYFlow in the Investigation Workbench.
- **Authentication:** Supabase Auth with supervisor, reviewer and administrator roles; row-level security plus API-level checks.
- **Testing:** Vitest (frontend), Pytest (backend and AI), and scenario-based evaluation under `ai/evaluation/`.

Architectural choices, alternatives and trade-offs are recorded in [decision records](docs/decisions/ADR/). The frontend design direction is documented in [design system](docs/design/DESIGN_SYSTEM.md).

## Repository structure

```text
frontend/   React presentation, workspaces and the Investigation Workbench
backend/    FastAPI API, authorization, persistence access and application services
ai/         Orchestrator, specialised workflows, tools, retrieval, extraction, evaluation
supabase/   PostgreSQL migrations, database tests and seed configuration
data/       Synthetic document generation and evaluation datasets
docs/       Architecture, data model, AI workflows, roadmap, design and decisions
.github/    Workflows, issue templates and pull request template
```

The project is a **modular monolith**, not a microservices architecture. The existing scaffold folders are a starting point; workspace folders will be aligned to the information architecture above during implementation.

## Implementation status

| Category | Status |
| --- | --- |
| Repository scaffold, licence, documentation | Implemented |
| Database schema, row-level security, investigation lifecycle API, synthetic seed data | Implemented and tested (Phase 2) |
| Document ingestion, AI workflows, remaining API, frontend workspaces, synthetic source files | Planned prototype capabilities |
| Demo AI runs driven by recorded tool events and a mock provider adapter | Planned simulation approach for the prototype, where a live provider is unavailable |
| DHIS2, KoboToolbox, government system integration, production SSO, large-scale OCR | Future integrations — not available and not assumed |

## Synthetic data and privacy

The prototype uses **fictional PHCs, personnel, records, metrics and outcomes**. The planned demonstration dataset covers five fictional PHCs across three fictional LGAs, multiple supervision periods, a recurring issue, a contradictory report, missing or incomplete evidence, a similar historical case at another PHC, a previous corrective intervention, a documented follow-up outcome and a new investigation awaiting a corrective-action decision.

These records are demonstration and test artefacts only. They are **not** Kwara State health statistics, government records or patient data. No live DHIS2, KoboToolbox or government connection is assumed. See [data model and seed plan](docs/data-model.md).

## Getting started

Requires Python 3.12 and a hosted Supabase project; no Docker. Put the variables from [configuration](docs/configuration.md) in a `.env` at the repository root (it is git-ignored). From `backend/`, in PowerShell:

```powershell
python -m venv .venv; .venv\Scripts\python -m pip install -e ".[dev]"
.venv\Scripts\python -m scripts.migrate          # apply supabase/migrations
.venv\Scripts\python -m scripts.create_app_role  # restricted DB role; writes DATABASE_URL to .env
.venv\Scripts\python -m scripts.seed             # synthetic dataset (idempotent)
.venv\Scripts\python -m scripts.ingest           # generate, store and extract the synthetic documents; embed summaries
.venv\Scripts\python -m pytest                   # runs against the hosted database, rolled back per test
.venv\Scripts\python -m uvicorn app.main:app     # API at /api/v1; needs SUPABASE_URL for sign-in
```

### Run the application

The frontend (React, Vite, Astryx) needs Node 20 or later. Sign-in uses Supabase Auth. Until the hosted project's publishable key is configured, a local stand-in serves the seeded synthetic users. Choose its password in `DEV_AUTH_PASSWORD` (8+ characters) in `.env` or in the terminal. Use three terminals.

Local sign-in emulator, from `backend/`:

```powershell
.venv\Scripts\python -m scripts.dev_auth
```

API, from `backend/`:

```powershell
$env:SUPABASE_URL='http://127.0.0.1:54321'; .venv\Scripts\python -m uvicorn app.main:app --port 8000
```

Frontend, from `frontend/` (first `npm install`):

```powershell
$env:SUPABASE_URL='http://127.0.0.1:54321'; npm run dev
```

Open <http://localhost:5173> and sign in as `supervisor.a@demo.invalid`, `supervisor.b@demo.invalid`, `reviewer@demo.invalid` or `admin@demo.invalid` with that password.

For real Supabase Auth instead, set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `.env`, give the demo users a password with `$env:DEMO_USER_PASSWORD='…'; .venv\Scripts\python -m scripts.set_demo_passwords`, and start the API and frontend without the `$env:SUPABASE_URL` override. The emulator is for local development only: never point a deployed backend at it.

Frontend checks, from `frontend/`: `npm test`, `npm run typecheck` and `npm run build`.

Further reading:

- [Architecture](docs/architecture.md)
- [Data model](docs/data-model.md)
- [AI workflows](docs/ai-workflows.md)
- [API and workflow contracts](docs/contracts/README.md)
- [Synthetic dataset](docs/synthetic-dataset.md)
- [Configuration](docs/configuration.md)
- [Implementation roadmap](docs/implementation-roadmap.md)
- [Frontend design system](docs/design/DESIGN_SYSTEM.md)

## Development roadmap

The roadmap prioritises one compelling, working end-to-end investigation over disconnected features:

1. Architecture and technical specifications.
2. Database and persistent investigation foundations.
3. Document ingestion and source-linked extraction.
4. Evidence retrieval, discrepancy detection and historical intelligence.
5. Orchestrated investigation, corrective-action drafting and human review.
6. Frontend integration, Investigation Workbench and evidence visualisation.
7. Follow-up verification, evaluation and end-to-end demonstration.

Phases, exit criteria and enhancements are detailed in [implementation roadmap](docs/implementation-roadmap.md).

## Contributing and licensing

Contributions are welcome. Please open an issue to discuss significant changes before submitting a pull request, keep changes focused, and include relevant tests where practical. Do not submit real health or personal data.

Released under the [MIT License](LICENSE).
