# ISS Evidence & Action Copilot

**From supervision evidence to investigated findings, accountable corrective action and verified outcomes.**

> A problem identified is not a problem resolved. A corrective action reported as completed is not proof that it worked.

ISS Copilot is an AI-assisted investigation platform for **Integrated Supportive Supervision (ISS)** of primary healthcare (PHC) facilities, built for the Kwara AI Summit 2.0. It reads supervision reports and checklists, finds where they contradict each other or lack evidence, connects current problems to similar past cases, and follows each corrective action through to a human decision on whether the problem was actually resolved.

**Live application:** <https://kwara-iss-evidence-copilot.vercel.app/> · **API:** <https://kwara-iss-evidence-copilot.onrender.com/health>

### ▶ Try it: open <https://kwara-iss-evidence-copilot.vercel.app/>, no sign-in needed

The site opens in a **read-only judging mode** over synthetic demonstration data.
- **Full lifecycle:** open **Investigations → INV-2026-0599**, then **View report**.
- **Live OpenRouter evidence analysis:** open **INV-2026-0725**.
- **Step by step:** see the [judge's demo guide](#judges-demo-guide).

> All facilities, people, records and outcomes in this prototype are **fictional**. Nothing here is a Kwara State health record or government statistic, and no government system is connected.

---

## The problem

Nigeria and Kwara State are investing in primary healthcare: in facilities, staff, essential services and the supervision systems that check how facilities are doing. Supportive supervision is where that investment meets day-to-day reality. Supervisors visit facilities, fill in checklists, write reports and agree actions.

Turning that evidence into lasting improvement is harder than collecting it:

- **Records disagree.** A checklist can record a water supply as available while the report for the same visit describes it as unreliable.
- **Evidence goes missing.** A repair is reported as completed, but no invoice, photograph or follow-up observation supports it.
- **Problems recur.** The same issue reappears in later rounds, and nobody connects it to the earlier record or to what was tried before.
- **Lessons stay local.** A similar problem may have been solved at another facility, but that experience is not easy to find or weigh.
- **Completion is not resolution.** An action marked "done" says nothing on its own about whether the problem went away.

Funding, staffing, equipment and infrastructure constraints are real, and software cannot fix them. What software *can* do is help supervisors see clearly what the evidence supports, what remains unresolved, and whether reported fixes are backed by later evidence. Then limited resources go where they are needed.

## The gap between existing tools

| Existing approach | What it does well | What remains open |
|---|---|---|
| Supervision checklists and forms | Record what was observed | Do not compare records across visits or sources |
| Health information systems and dashboards (e.g. DHIS2) | Track indicators over time | Do not investigate *why* records disagree or whether a fix is evidenced |
| Action plans and minutes | List agreed actions | Rarely link an action to the evidence that justified it, or check the evidence that it worked |

ISS Copilot is **complementary** to these systems. It does not replace data collection or dashboards. It adds the investigative step between them:

**evidence → investigation → findings → human decision → corrective action → follow-up → verification → human closure.**

## The solution

One investigation is a persistent case file. For a facility and supervision period, a supervisor links the relevant records, and the system:

1. **Extracts** every paragraph, table row and checklist item with its exact location and a reading-confidence score.
2. **Analyses** the evidence for contradictions, missing evidence, unsupported claims and recurring problems. Every finding is linked to the passages that support or contradict it.
3. **Holds for human review.** A supervisor confirms, rejects or requests more evidence for each finding. Nothing proceeds on unreviewed AI output.
4. **Compares history.** Confirmed findings are matched to past cases from other facilities, with an explicit statement of similarities, differences and transferability.
5. **Drafts corrective actions**, each tied to findings and evidence, with success criteria and the verification evidence required.
6. **Waits for human approval.** A supervisor approves, modifies or rejects each proposal.
7. **Tracks implementation and follow-up**, including new follow-up documents.
8. **Verifies** whether the follow-up evidence supports resolution. A reported completion with no supporting evidence is flagged, not accepted.
9. **Closes on a human decision**, recording the outcome (for example resolved or partially resolved) and the rationale.

## Why this is different

- **It investigates, it does not just report.** The unit of work is a question about a facility ("did the borehole repair restore a reliable water supply?"), not an indicator.
- **Every claim is traceable.** Findings cite specific evidence items; the model's output is rejected if it cites evidence that was not supplied.
- **It closes the loop.** The system follows a problem from first evidence to a verified, human-recorded outcome, instead of stopping at "action assigned".
- **It treats "completed" as a claim to check.** Unsupported completion claims become findings in their own right.
- **History is used carefully.** Past cases inform proposals, but every comparison states that similarity does not prove a shared cause or guarantee that an intervention will work elsewhere.

## How the AI orchestration works

```mermaid
flowchart LR
    UI["React workbench<br/>(Vercel)"] -->|"/api/v1"| API["FastAPI backend<br/>(Render)"]
    API --> ORCH["Workflow orchestrator<br/>stage gates · executions · attempts · tool trace"]
    ORCH --> A["1 · Evidence analysis<br/><b>live LLM via OpenRouter</b>"]
    ORCH --> B["2 · Historical intelligence<br/>similarity retrieval + rules"]
    ORCH --> C["3 · Corrective action<br/>rule-based drafting"]
    ORCH --> D["4 · Verification<br/>rule-based assessment"]
    A & B & C & D --> DB[("Supabase Postgres<br/>row-level security · audit trail · pgvector")]
    HUMAN(["Supervisor decisions"]) --> API
```

The **orchestrator** (`backend/app/services/investigations/workflows.py`) owns investigation state. For each run it:

- checks that the case is at the right stage and that every gate is satisfied. Examples: extraction complete, every finding decided, analysis not stale;
- records a **workflow execution** with numbered **attempts**, the provider and model, the prompt version and each **tool call**;
- validates every output against a JSON contract (`docs/contracts/workflows.schema.json`) before anything is saved;
- writes results only when an attempt completes. A failed attempt leaves no partial records and can be retried, keeping its history.

### What is live AI and what is deterministic

| Workflow | Current implementation |
|---|---|
| Evidence analysis | **Live LLM inference through OpenRouter** (model set by `LLM_MODEL`), grounded in deterministic checks. Output is schema-validated and must cite supplied evidence. Can fall back to rules-only mode (`LLM_PROVIDER=mock`), which is labelled as such in the interface |
| Historical intelligence | Vector similarity retrieval plus rule-based comparison text. The deployed build uses a deterministic hashing embedder, not a semantic embedding model |
| Corrective action drafting | Deterministic, rule-based templates |
| Verification | Deterministic, rule-based assessment of follow-up evidence |

Every result shows where it came from. Model output is labelled with its provider and model; rule-based output is labelled "Deterministic analysis, not an AI model". The four workflows are **specialised, orchestrated steps**, not autonomous agents: people decide at every gate.

**Transparency in practice:**
- **One live model.** The only live LLM inference is evidence analysis. Everything else is deterministic code whose output is labelled as such.
- **Historical retrieval is not semantic.** It uses deterministic hashing-based embeddings: shared words raise similarity, but meaning is not modelled. The pipeline can use semantic embeddings, but they are not used in the deployed build.
- **People decide.** Supervisors confirm or reject findings, approve, modify, return or reject proposals, accept verification assessments and close cases. Each decision is stored with the person, time and reason.
- **Reported is not verified.** Progress updates and "completed" statements are recorded as claims. Only follow-up evidence, assessed against the action's success criteria and accepted by a person, counts as verification.

## End-to-end investigation lifecycle

| # | Stage | Who acts |
|---|---|---|
| 1 | Evidence collection: link the facility's records | Supervisor |
| 2 | Analysis | Evidence analysis workflow |
| 3 | Finding review: confirm, reject or request evidence | Supervisor (reviewers can request evidence) |
| 4 | Historical review | Historical intelligence workflow |
| 5 | Action proposal | Corrective action workflow |
| 6 | Action approval: approve, modify or reject | Supervisor |
| 7 | Action in progress: progress notes and follow-up evidence | Supervisor |
| 8 | Verification | Verification workflow, then human acceptance |
| 9 | Closure review | Supervisor |
| 10 | Closed, with a recorded outcome and rationale | Supervisor |

**In the current code, not yet on the live site:** analysis cannot start until extraction is complete, and a closed investigation can be **rerun**. A rerun creates a new case with the same question and records, starting again from evidence collection, and leaves the original and its audit history untouched.

## Demonstration scenario (synthetic data)

Investigation **INV-2026-0599** at *Demo PHC 02* walks through the full loop:

1. **Recurring problem:** water-supply problems appear in supervision rounds R1, R2 and R3.
2. **Contradiction:** for the same round, the checklist records water as available while the report describes it as unreliable.
3. **Unsupported claim:** a report states the borehole pump was repaired, but no supporting evidence is linked. The system classifies it as an *unverified claim*, not a resolution.
4. **History and planning:** confirmed findings are compared with a similar past case at another demo facility. Corrective actions are drafted with success criteria, then approved, modified or rejected by a supervisor.
5. **Verification:** a later follow-up report is uploaded and assessed. The supervisor closed the case as **partially resolved**, because not every action was verified as resolved.

INV-2026-0599's four workflow runs were produced in **deterministic mode**, and the interface labels them as such. For live model output, open **INV-2026-0725**: its evidence analysis is labelled `openrouter · prime-intellect/intellect-4:free`.

Open the case, use **View report** for the full record, and explore the evidence graph, timeline and execution history in the workbench.

**Screenshots** are not included in this README. The live application is the reference: every screen above can be opened there without signing in.

## Judge's demo guide

Everything below runs on the live site in read-only mode, so there are no sign-in or decision buttons. All data is synthetic.

1. **Open <https://kwara-iss-evidence-copilot.vercel.app/>.** The Overview shows case counts, findings awaiting review and recent activity, under a "Public judging demo: read-only" banner.
2. **Live AI: INV-2026-0725.** Open **Investigations** and choose INV-2026-0725.
   - In the stage list, the *Evidence analysis* stage is labelled `openrouter · prime-intellect/intellect-4:free`: genuine model output.
   - Click a finding to see the passages it cites, with document and location.
   - Its findings are still awaiting human review: the model's output has not taken effect.
3. **Full lifecycle: INV-2026-0599.** Open it from **Investigations**. Its four workflow runs were produced in **deterministic mode** and are labelled as such.
   - **Evidence traceability:** the *Evidence graph* and *Evidence explorer* tabs link each finding to the exact passages behind it, including contradicting and missing records.
   - **Findings and human decisions:** each finding shows its classification and the supervisor's decision with name, time and reason.
   - **Execution history:** every run, attempt and tool call is listed, with provider and model.
   - **Historical comparison:** the *Historical comparison* tab shows the similar past case, the differences and the caveat that similarity does not prove a shared cause.
4. **Corrective actions:** open **Corrective Actions** (`/actions`) and select an action of INV-2026-0599. The *Action trace* runs from the original draft and who produced it, through the human decision (with a changed-fields table where a proposal was modified), to the approved action.
5. **Follow-up and verification:** open **Verification** (`/verification`). Look for:
   - follow-up evidence;
   - implementation updates, labelled as reported claims;
   - the assessment's met and unmet criteria, with the evidence each one cites;
   - the supervisor's acceptance, which is separate from the closure decision.
6. **Report:** open **Reports** (`/reports`) and choose INV-2026-0599, or use **View report** on the case. It records the evidence, findings, decisions, actions, verification and the human closure, *partially resolved*, with its reason.

## Evidence integrity and human oversight

The first four points below are in the current code but **not yet deployed** to the live site.

- **Extraction status per document.** Each document is *ready*, *needs review*, *failed* or *processing*. Low-confidence readings name the exact passages.
- **Analysis waits for extraction.** The backend refuses to start evidence analysis until every linked document is extracted and any low-confidence reading has been accepted by a supervisor. The refusal names the blocking document.
- **Two separate reviews.** Accepting an extraction says only that the file was read correctly. It never confirms a finding.
- **Reruns keep history.** Re-extracting a document adds new versions of changed passages and keeps the old ones. If changed evidence was cited by the last analysis, that analysis is marked **stale** and later stages are blocked until it is rerun.
- **Grounded findings.** Model findings that cite unknown evidence, or none, are rejected and the attempt fails visibly. There is no silent fallback to rules.
- **Human decisions are append-only.** Finding decisions, action decisions, verification acceptance and closure are recorded with the person and the rationale, and an audit trail records every change.
- **Row-level security** on the application tables limits each user to their facilities and LGAs. The public judging mode is read-only, enforced in three places: the request filter, role checks and a read-only database transaction.

AI findings are **decision support**, not established facts and not government decisions. A supervisor remains responsible for every confirmation, approval and closure.

## Expected public-service impact

- **Supervisors** spend less time cross-reading records and more time on the problems the evidence actually shows.
- **PHC managers and LGA teams** see which issues are unresolved, which actions lack evidence, and which problems recur.
- **Programme leads** get a traceable record linking each intervention to the evidence of its result.
- **Communities** benefit when reported fixes are checked rather than assumed.

## Feasibility and pilot pathway

The prototype runs end to end today: a hosted frontend and API, a managed Postgres database with row-level security, and live model inference for evidence analysis. A realistic adoption path:

1. **Controlled pilot** with a small number of facilities and *authorised* supervision records, under agreed data governance.
2. **Mandatory supervisor review** of every AI finding, as already enforced by the system.
3. **Evaluate accuracy and usefulness** against supervisors' own judgement before any wider use.
4. **Integrate only where authorised** with existing reporting systems, rather than duplicating data entry.
5. **Role-based access, audit, training and data protection** established before expansion.
6. **Expand gradually**, based on measured results.

**Proposed pilot evaluation metrics** (to be measured; these are not achieved results):

| Metric | What it would show |
|---|---|
| Investigation time | Time from linking records to decided findings, against current practice |
| Evidence-linked findings | Share of findings whose cited evidence a reviewer agrees supports them |
| Corrective-action accountability | Share of findings with an approved action, an owner and a deadline |
| Follow-up evidence completeness | Share of approved actions with the required follow-up evidence submitted on time |
| Verification rates | Share of "completed" actions whose resolution is supported by verified evidence |
| Recurrence of identified issues | How often a resolved issue reappears in later supervision rounds |

Agreement between AI findings and human reviewers, and false-positive and missed-discrepancy rates, would also be tracked. None of these can be claimed today. They require a real-world pilot with authorised records and baseline data from current supervision practice, measured before and during use.

## Current capabilities and limitations

**Implemented:**
**On the live site:**
- investigation lifecycle with stage gates;
- document upload and extraction (PDF, DOCX, XLSX);
- live LLM evidence analysis via OpenRouter;
- finding review;
- historical comparison;
- corrective-action drafting, approval, modification and rejection;
- progress and follow-up tracking;
- verification;
- human closure and investigation reports;
- public read-only judging mode.

**In the current code, not yet deployed:**
- the extraction-complete gate before analysis;
- document-level extraction review and acceptance;
- extraction reruns that keep earlier versions;
- stale-analysis blocking;
- case rerun.

Extraction-gate tests passed (5/5), public-mode tests passed (14/14), and affected frontend tests passed (38/38). The lifecycle and LLM test suites timed out and remain unverified.

**Limitations:**
- Only evidence analysis uses a live language model. Historical comparison, drafting and verification are deterministic. The deployed embeddings use a hashing stand-in, not a semantic model.
- Workflow runs execute synchronously within the request; there is no background job queue.
- Live analysis on OpenRouter's free tier is subject to its rate limits and model availability.
- Downloading or re-extracting the *seeded* demonstration documents does not work on the deployed site: their original files exist only in local development storage. Uploaded documents work.
- Verification reads topic status and source type; it does not judge image or scan content.
- No connection to DHIS2, KoboToolbox or any government system exists. These are future integration opportunities.
- This is a hackathon prototype, not a production system. It has not been security-audited or evaluated on real records.

## Technical architecture

- **Frontend:** React 19, Vite, TypeScript, React Router and the Astryx design system, deployed on Vercel. The Vercel deployment proxies `/api` to the backend.
- **Backend:** Python 3.12, FastAPI and Pydantic, as a modular monolith deployed on Render.
- **AI:** `ai/` package with
  - an OpenRouter provider adapter using strict JSON-schema output;
  - deterministic extraction and analysis tools;
  - retrieval;
  - versioned prompts and workflow contracts.
- **Data:** Supabase PostgreSQL with pgvector, row-level security on application tables, append-only decision and audit tables, and versioned SQL migrations in `supabase/migrations/`.
- **Auth:** Supabase Auth with supervisor, reviewer and administrator roles. An optional read-only public mode is set with `PUBLIC_DEMO=true`.
- **Testing:** Pytest against the hosted database, with every test rolled back; Vitest for the frontend.

```text
frontend/   React workbench and workspaces
backend/    FastAPI API, services, auth, persistence
ai/         Workflows, tools, providers, extraction, retrieval, prompts
supabase/   Migrations and synthetic seed data
data/       Synthetic document generation
docs/       Architecture, data model, AI workflows, contracts, decisions
```

## Getting started

Requires Python 3.12, Node 22.22 or later, and a hosted Supabase project. Put the variables from [configuration](docs/configuration.md) in a git-ignored `.env` at the repository root. From `backend/`, in PowerShell:

```powershell
python -m venv .venv; .venv\Scripts\python -m pip install -e ".[dev]"
.venv\Scripts\python -m scripts.migrate          # apply supabase/migrations
.venv\Scripts\python -m scripts.create_app_role  # restricted DB role; writes DATABASE_URL to .env
.venv\Scripts\python -m scripts.seed             # synthetic dataset (idempotent)
.venv\Scripts\python -m scripts.ingest           # generate, store and extract the synthetic documents
.venv\Scripts\python -m uvicorn app.main:app     # API at /api/v1
```

For local sign-in without Supabase Auth, run the emulator (`.venv\Scripts\python -m scripts.dev_auth`, with `DEV_AUTH_PASSWORD` set) and start the API and frontend with `$env:SUPABASE_URL='http://127.0.0.1:54321'`. Frontend, from `frontend/`: `npm install`, then `npm run dev`.

To use live evidence analysis, set these on the backend: `LLM_PROVIDER=openrouter`, `LLM_MODEL` (a model with structured-output support) and `OPENROUTER_API_KEY`. `LLM_REASONING_EFFORT=low` is optional. See [configuration](docs/configuration.md).

Further reading: [architecture](docs/architecture.md) · [AI workflows](docs/ai-workflows.md) · [data model](docs/data-model.md) · [contracts](docs/contracts/README.md) · [synthetic dataset](docs/synthetic-dataset.md).

## Research and references

The public-health context above is described qualitatively. No statistics or external citations are included, because none could be verified within the submission deadline, and the project does not present unverified figures. The demonstration data is entirely synthetic; see [synthetic dataset](docs/synthetic-dataset.md).

## AI-assisted development

The project was built by directing AI tools through scoped tasks, then inspecting their output, checking the implementation, running tests and correcting issues.

| Tool | Contribution |
|---|---|
| ChatGPT | Problem research, system architecture, workflow design, the seven-phase roadmap, implementation planning, prompts for coding agents and code review |
| Claude Code | Repository readiness audit, backend foundation, Supabase setup, API implementation, JWT security corrections, testing and final deployment checks |
| OpenCode | Repository scaffolding, feature implementation, frontend and backend development, debugging and tests |
| OpenDesign | UI and UX exploration and interface design |
| OpenRouter | Live LLM inference for evidence analysis in the running application |

## Licence

Released under the [MIT License](LICENSE). Do not submit real health or personal data.
