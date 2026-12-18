# API and Workflow Contracts

**Status: planned.** Contract-first definitions for implementation. No endpoint or workflow exists yet.

| File | Contains |
| --- | --- |
| [openapi.json](openapi.json) | HTTP API (OpenAPI 3.1), base path `/api/v1`, record shapes and per-operation roles (`x-roles`) |
| [workflows.schema.json](workflows.schema.json) | JSON Schema 2020-12 inputs and outputs for the four workflows, and the shared status vocabularies |

Status values are defined once in `workflows.schema.json` and referenced by the API. Transitions are defined once in the [data model](../data-model.md#4-lifecycle-states). The backend's Pydantic models must match these files, and the frontend client is typed from the API contract.

## Request rules

- Authentication is a Supabase Auth JWT. Role and facility/LGA scope are read from the database, never from the request.
- A record outside the caller's scope returns `not_found`, so its existence is not disclosed.
- The one cross-scope read is the de-identified [historical case summary](../data-model.md#historical-case-sharing). The original case is a separate, scoped operation.
- No request or response carries a database, Supabase or model-provider credential.
- Unknown request fields are rejected. Every decision, pause, resume, cancellation and override needs a non-empty reason or rationale.
- State changes are conditional updates on the current status. A stale or repeated request fails with `invalid_transition` or `conflict` and changes nothing.
- Workflow requests return `202`. Clients poll the execution; a workflow failure is reported on the attempt, not as an HTTP error.
- Lists use cursor pagination.

## Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `validation_error` | 422 | Body or parameters fail the schema |
| `unauthenticated` | 401 | Missing or invalid token |
| `forbidden` | 403 | Role does not allow the operation |
| `not_found` | 404 | Missing or outside scope |
| `invalid_transition` | 409 | The current status does not allow the operation |
| `gate_not_satisfied` | 409 | A required human decision or input is missing |
| `conflict` | 409 | Concurrent change or duplicate, such as the same file hash for a facility |
| `unsupported_file` | 422 | Unsupported type, too large or no text layer |
| `internal_error` | 500 | Unexpected failure; no internal detail is returned |

## Workflow output validation

The backend validates every output against its schema **and** these rules before writing domain records. A violation fails the attempt (`error_code = invalid_output`, retryable).

1. Every referenced ID (evidence item, finding, evidence link, case, comparison, action, criterion) must appear in that attempt's input or retrieval results.
2. A model cannot create a `confirmed_finding`, set a review status, approve an action or close anything. These fields are absent from the output schemas.
3. Every finding has at least one evidence link. A `missing` link names the expected evidence; every other role names an evidence item.
4. Corrective actions reference only human-confirmed findings that are not `ai_hypothesis`.
5. Every comparison carries the causation caveat verbatim and states differences.
6. Verification returns exactly one result per success criterion. `met` and `not_met` cite follow-up evidence observed after approval. An action with no usable follow-up evidence is `insufficient_evidence`.

Schema-valid output that does not cover its whole input is stored on the attempt with `is_complete = false`. It creates no domain records unless a supervisor overrides it.

## Human-review boundaries

| Workflow | May create | Only a human may |
| --- | --- | --- |
| `evidence_analysis` | Findings (`pending`) and evidence links | Confirm, reject or request more |
| `historical_intelligence` | Case comparisons (advisory) | Decide whether a lesson is relevant |
| `corrective_action` | Draft actions (`awaiting_approval`) | Approve, modify, reject or return |
| `verification` | Assessments (`pending`) | Accept, request more follow-up, close |

## Not covered yet

Overview and Reports aggregation endpoints (added with the Phase 7 reports), user administration (demo users are seeded) and any external integration.
