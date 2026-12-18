# Kwara ISS Evidence & Action Copilot

A prototype decision-support platform for investigating Integrated Supportive Supervision (ISS) evidence in Primary Healthcare (PHC) facilities in Kwara State.

The copilot is being designed to help supervision officers move from scattered supervision records to traceable findings and actionable corrective recommendations. It brings document evidence, historical cases and corrective-action outcomes into a single workspace, while keeping human review, approval and verification explicit at every consequential step.

> **Status:** This repository is at the foundation/scaffolding stage. The application, database schema and AI workflows described below are planned, not yet implemented.

## The problem

Supervision of primary healthcare facilities produces records that are difficult to reason about at scale:

- **Reviewing supervision records is slow and fragmented.** Observations are spread across documents, spreadsheets and visit reports, often with inconsistent structure.
- **Recurring issues are hard to see.** Problems that appear across facilities or across successive visits are not easily connected.
- **Reports can contradict each other.** A later report may close an issue that earlier evidence suggests is unresolved, and reconciling those accounts requires manual cross-checking.
- **Corrective actions are difficult to trace.** It is often unclear which action was taken, on what evidence, and with what outcome.
- **Reported resolutions are rarely verified.** An action marked "completed" is not the same as an outcome independently confirmed by evidence.

The result is that supervision effort can be repeated, gaps persist, and decisions lack a clear evidence trail.

## Proposed solution

The platform will provide a single workspace that:

- **Ingests and processes supervision documents**, converting them into structured, searchable records.
- **Extracts structured observations and source-linked evidence**, so every finding can be traced back to its original passage.
- **Identifies discrepancies and recurring issues** across visits and facilities.
- **Investigates similar historical cases** across facilities to surface prior interventions and their outcomes.
- **Helps officers examine previous corrective actions** and what happened after they were implemented.
- **Drafts evidence-backed findings and corrective-action recommendations** with explicit evidence references and stated limitations.
- **Supports human review, approval and independent verification**, with approval, completion and verification kept as distinct states.

**AI-generated findings and recommendations are decision-support outputs. They are not authoritative government decisions and do not replace the judgement or accountability of human officers.**

## Core capabilities

The intended product is organised around the following modules:

| Module | Purpose |
| --- | --- |
| **Overview** | An editorial entry point summarising priority investigations, pending human decisions, verification queues and recent supervision activity, with a clear next step for each item. |
| **Evidence Library** | A searchable register of processed documents with status, type, facility and reporting-period filters. |
| **Document Import** | An upload and processing workspace that tracks queued documents through extraction, structuring and human review. |
| **AI Investigations** | A workbench that assembles evidence, recorded agent activity, findings, related cases and a draft recommendation for a single investigation question. |
| **Corrective Actions** | A master-detail workspace for reviewing, approving, returning or rejecting draft actions, recording verification evidence, and inspecting decision history. |
| **Facilities & History** | Facility profiles with supervision history, related investigations, cases and corrective actions. |

## How AI investigations work

The intended investigation workflow is:

1. **Receive an investigation question** about a facility, indicator or suspected issue.
2. **Retrieve relevant facility records and historical evidence** from the evidence store.
3. **Compare records and identify discrepancies**, including contradictions between reports.
4. **Examine similar cases across facilities** to find prior interventions and their recorded outcomes.
5. **Produce findings with traceable evidence references**, distinguishing retrieved evidence from AI interpretation.
6. **Draft recommendations for human review**, labelled as drafts until an officer approves them.

Two guardrails are central to the design:

- **Similarity does not establish a shared cause.** Related cases are references for consideration, not proof of causation.
- **Reported completion does not equal independent verification.** Verification requires a human-recorded evidence note.

## Technology stack

The following stack is **planned** and has not yet been implemented:

- **Frontend:** React, Vite, TypeScript.
- **Backend:** Python, FastAPI, Pydantic.
- **Database and storage:** Supabase PostgreSQL, Supabase Storage and pgvector.
- **Evidence visualization:** React Flow / XYFlow.
- **Document processing:** PyMuPDF, python-docx, openpyxl and OCR tooling.
- **Testing:** Vitest and Pytest.

## Repository structure

```text
frontend/   React presentation, interactions, dashboard and evidence graph
backend/    FastAPI API, authorization, database operations and application services
ai/         Document interpretation, retrieval, investigation orchestration,
            comparison and recommendation drafting
supabase/   PostgreSQL migrations, database tests and seed configuration
data/       Synthetic data generation and evaluation datasets
docs/       Architecture, design, evaluation and technical decisions
.github/    Workflows, issue templates and pull request template
```

The project follows a **modular monolith** architecture, not a microservices architecture.

## Project status

The repository currently contains only the directory scaffold and its supporting documentation. Application functionality, database migrations and AI workflows are **not yet implemented**. There is no running application, no backend service and no populated database at this stage.

## Synthetic data and privacy

The prototype uses **fictional PHC facilities and synthetic supervision records** for demonstrations and testing. It does not contain real Kwara government records, patient records or personal data. Any future demonstration data will remain synthetic unless explicitly stated otherwise.

## Development roadmap

The planned implementation sequence is:

1. **Architecture and technical specifications.**
2. **Database and API foundations.**
3. **Document ingestion and extraction.**
4. **Evidence retrieval and discrepancy detection.**
5. **AI investigation workflow.**
6. **Frontend integration and evidence visualization.**
7. **Evaluation and demonstration.**

## Contributing and licensing

Contributions are welcome as the project develops. Please open an issue to discuss significant changes before submitting a pull request, keep changes focused, and include relevant tests where practical.

This project is released under the **MIT License**. See [LICENSE](LICENSE) for the full text.
