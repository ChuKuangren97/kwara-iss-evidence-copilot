# AI Workflows

**Status: planned.** This document specifies the intended orchestration architecture, specialised workflows, tool contracts and observability rules. Typed inputs and outputs are defined in [workflow contracts](contracts/README.md). No workflow, prompt or tool has been implemented.

## 1. Architectural approach

The system uses a **coordinated orchestration architecture**, not a collection of independent agents or a general chatbot. A single `Investigation Orchestrator` owns investigation state and coordinates four specialised workflows. Workflows are explicit stages with typed inputs and outputs; they do not converse with each other or act autonomously.

| Component | Location (planned) | Responsibility |
| --- | --- | --- |
| Investigation Orchestrator | `ai/agent/` | State, scheduling, dependencies, gates, retries, consolidation, history |
| Workflow definitions | `ai/agent/` | Stage logic for the four workflows below |
| Prompts | `ai/agent/prompts/` | Versioned prompt templates and output schemas |
| Tool registry | `ai/tools/` | Deterministic operations over documents, evidence, cases and actions |
| Retrieval / extraction | `ai/retrieval/`, `ai/extraction/` | Embedding-based retrieval and structured extraction |
| Deduplication | `ai/deduplication/` | Near-duplicate evidence and case detection |
| Evaluation | `ai/evaluation/` | Scenarios and expected outputs |
| Tests | `ai/tests/` | Workflow and tool tests with the mock provider |

## 2. Orchestrator responsibilities and lifecycle

The orchestrator:

- Manages investigation workflow state and stage dependencies.
- Selects and invokes tools through the tool registry.
- Passes structured outputs between workflows as typed references stored in the database.
- Handles retries with bounded backoff; every retry is a new attempt.
- Consolidates findings and flags conflicting results.
- Enforces human approval gates; it cannot approve or close anything itself.
- Persists execution history with status, tools, inputs, outputs, errors and timestamps.
- Maintains traceability from each output back to source evidence.

Execution lifecycle:

```mermaid
flowchart TD
  A["evidence_analysis"] --> G1{"Human finding review"}
  G1 -->|"Confirmed"| H["historical_intelligence"]
  G1 -->|"More evidence or investigation"| A
  G1 -->|"None confirmed"| CR
  H --> C["corrective_action"]
  C --> G2{"Human action approval"}
  G2 -->|"Returned"| C
  G2 -->|"More evidence or investigation"| A
  G2 -->|"All rejected"| CR
  G2 -->|"Approved"| F["Implementation and follow-up"]
  F --> V["verification"]
  V --> CR{"Human verification and closure review"}
  CR -->|"More follow-up"| F
  CR -->|"Close"| DONE["Closed; history preserved"]
```

Each box is one `WorkflowExecution` with one or more attempts. A workflow is started by a supervisor, and the backend refuses to start it until the preceding gate is satisfied. Transitions, pause, resume and failure are defined in the [data model](data-model.md#4-lifecycle-states).

## 3. Tool contract

Every tool is deterministic where possible and declares:

| Property | Description |
| --- | --- |
| `name` | Stable identifier, e.g. `evidence.retrieve` |
| `inputs` | Typed parameters validated before invocation |
| `output` | Typed structured result, plus source references where applicable |
| `provenance` | Source document and evidence item IDs used |
| `failure_modes` | Expected errors and whether they are retryable |

Planned tool set:

| Tool | Purpose |
| --- | --- |
| `ingest.document` | Store a document and create its `SourceDocument` record |
| `extract.observations` | Produce `EvidenceItem` records from a document (ingestion, before analysis) |
| `evidence.retrieve` | Retrieve relevant evidence items by filters and embedding similarity |
| `evidence.compare` | Align observations and surface contradictions or gaps |
| `findings.classify` | Apply the evidence classification model to candidate findings |
| `cases.retrieve` | Retrieve shared historical case summaries by similarity, issue category and period |
| `cases.compare` | Compare context, factors, interventions and outcomes |
| `actions.draft` | Produce draft corrective actions from validated findings |
| `verification.assess` | Compare follow-up evidence with approved criteria |
| `audit.record` | Append an audit event |

## 4. Workflow A — Investigation & Evidence Analysis

| Aspect | Specification |
| --- | --- |
| **Responsibilities** | Process supervision records; extract structured observations; identify contradictions, discrepancies and missing/incomplete evidence; classify findings; produce source-linked analysis. |
| **Inputs** | Investigation ID, objective, facility/LGA, supervision period, linked `SourceDocument` and `EvidenceItem` references. |
| **Outputs** | `Finding` records with classification, statement, why-it-matters and next step; `EvidenceLink` records with role `supports`, `contradicts`, `missing` or `incomplete`. |
| **Tools** | `evidence.retrieve`, `evidence.compare`, `findings.classify`. |
| **Dependencies** | Source documents ingested; extraction status usable (`indexed` or reviewed). |
| **Error states** | Extraction failed, insufficient evidence, provider failure, contradictory outputs, incomplete structured output. |
| **Human review** | Findings are reviewed at the finding gate; an AI hypothesis cannot be promoted to confirmed without a human decision and supporting evidence. |
| **Provenance** | Every finding links to evidence items with a role and rationale. Unavailable evidence is recorded as `missing_evidence` or `incomplete_evidence`. |

## 5. Workflow B — Historical Intelligence

| Aspect | Specification |
| --- | --- |
| **Responsibilities** | Retrieve de-identified case summaries across facilities and LGAs; compare contributing factors, context, previous interventions and documented outcomes; assess whether lessons may transfer. |
| **Inputs** | Human-confirmed findings, the current facility/LGA context, supervision period, similarity search parameters. |
| **Outputs** | `CaseComparison` records with similarity, differences, transferability assessment and confidence note. |
| **Tools** | `cases.retrieve`, `cases.compare`, `evidence.retrieve` (the current investigation's evidence only). |
| **Access** | Sees only [shared summaries](data-model.md#historical-case-sharing) of other facilities' cases; never their records, documents or evidence. |
| **Dependencies** | Finding gate satisfied; historical case index populated. |
| **Error states** | No similar cases found, historical records incomplete, conflicting outcomes, retrieval failure. |
| **Human review** | Transferability notes are advisory. A supervisor decides whether a historical lesson is relevant. |
| **Provenance** | Each comparison cites the historical case and the current finding; historical outcomes are labelled and stored separately from current-case evidence. |

**Critical rule:** similarity does not prove a shared underlying cause. A previously successful intervention is not automatically appropriate for another facility. The workflow must include this caveat in every comparison and state what differs as well as what is similar.

## 6. Workflow C — Corrective Action

| Aspect | Specification |
| --- | --- |
| **Responsibilities** | Translate validated findings into proposed actions; identify responsible roles; suggest deadlines; define measurable success criteria; specify evidence required for verification; link actions to originating findings. |
| **Inputs** | Human-confirmed findings, historical comparisons, facility context. |
| **Outputs** | Draft `CorrectiveAction` records with `proposed_action`, `responsible_role`, `deadline`, `success_criteria`, `required_verification_evidence` and finding link. |
| **Tools** | `actions.draft`, `evidence.retrieve`. |
| **Dependencies** | Finding gate satisfied and historical review completed (finding no similar case counts). Drafts are never created from unconfirmed findings or AI hypotheses. |
| **Error states** | No validated finding, vague criteria, missing owner or verification requirement, provider failure. |
| **Human review** | Mandatory approval gate: approve, modify and approve, reject, or return for revision. Decisions are recorded as `HumanDecision`. |
| **Provenance** | Each proposal links to its finding and supporting evidence; AI-generated drafts are flagged `is_ai_generated = true`. |

## 7. Workflow D — Verification

| Aspect | Specification |
| --- | --- |
| **Responsibilities** | Retrieve subsequent evidence; compare it with the original issue and approved action criteria; assess progress and outcome; identify unresolved gaps; produce a verification assessment for human review. |
| **Inputs** | Approved `CorrectiveAction`, its success criteria and required evidence, original findings, follow-up `SourceDocument`/`FollowUpEvidence` references. |
| **Outputs** | `VerificationAssessment` with outcome `resolved`, `partially_resolved`, `unresolved` or `insufficient_evidence`, criterion-by-criterion result and unresolved gaps. |
| **Tools** | `evidence.retrieve`, `evidence.compare`, `verification.assess`. |
| **Dependencies** | Approved action. Without usable follow-up evidence the outcome is `insufficient_evidence`. |
| **Error states** | No follow-up evidence, evidence predates the action, conflicting signals, incomplete output. |
| **Human review** | Assessment is advisory; a supervisor accepts it, requests more follow-up, or records final closure. |
| **Provenance** | Each criterion result cites follow-up evidence and the approved criteria it tests. |

If follow-up evidence is absent or unusable, the workflow records `insufficient_evidence` rather than inferring success or failure. Reported completion of an action is never treated as verified improvement.

## 8. Model and provider abstraction

`ai/agent/` defines a provider-neutral interface supporting structured output and embeddings. Concrete adapters target a hosted provider or a deterministic mock. Implemented in `ai/providers.py`. With `LLM_PROVIDER=mock`, Workflow A's output comes from deterministic rules (`ai/tools/evidence.py`) and Workflow B's from templates (`ai/tools/cases.py`); attempts record provider `mock` with model `rules-v1` or `templates-v1`, and findings and comparisons expose that provider, so mocked output is never presented as model output. A live model receives the same evidence and tool results, and its output passes the same checks: the contract schema, then every referenced evidence item, finding and case must come from that attempt's input or retrieval. A failing output fails the attempt as retryable `invalid_output` and writes no records.

The initial hosted provider is OpenRouter for both the language model and embeddings (`thenlper/gte-base`, 768 dimensions), selected by [configuration](configuration.md). Tests and development use the mock adapter, which needs no network or key.

Prompts are versioned files in `ai/agent/prompts/` with explicit output schemas. Prompt version is recorded with workflow executions so an output can be reproduced or compared during evaluation.

## 9. Observability without private reasoning

Recorded for every workflow execution:

- Workflow name.
- Execution status and attempt number.
- One `ToolExecution` per tool call, with its source records.
- Structured input and output references (or links to stored artefacts).
- Timestamps, errors and retry information.
- Completion status and human decision reference where applicable.

**Not recorded or displayed:** private model chain-of-thought. The Workbench shows concise decision summaries, source references, observable activity and verifiable outputs. A summary states what the evidence shows, what it does not show and what a human must decide.

## 10. Failure, incompleteness and conflict handling

| Situation | Handling |
| --- | --- |
| Incomplete output | Store partial output on the attempt with `is_complete = false`; block downstream stages until completed or a human explicitly overrides with a recorded reason. |
| Failed workflow | Mark `failed`, pause the investigation, surface the failing stage and missing evidence; allow bounded retry. |
| Conflicting results | Keep both results, add a conflict flag and route to human review; never silently pick one. |
| Missing evidence | Emit classification `missing_evidence` or `incomplete_evidence`; state limitations explicitly. |
| Human intervention | Human decision overrides the workflow output with actor, rationale and timestamp; original output remains in history. |

## 11. Evaluation

`ai/evaluation/scenarios/` holds demonstration scenarios derived from the synthetic dataset; `ai/evaluation/expected_outputs/` holds expected classifications, evidence links, gating behaviour and verification outcomes. Evaluation checks:

- Correct finding classification and promotion discipline.
- Evidence traceability for every important output.
- Correct refusal to invent support for missing evidence.
- Historical comparisons include differences and the causation caveat.
- No action passes a gate without a human decision.
- Verification outcomes distinguish completion from independently evidenced improvement.
- Failure and conflict paths behave as specified.

## 12. Status legend

- **Planned prototype:** orchestrator, workflows, tools, prompts and evaluation scenarios.
- **Planned simulation:** mock provider adapter and recorded tool events for a reproducible demo.
- **Future:** live provider integrations at scale, external system connectors, and any production-grade agent framework adoption.
