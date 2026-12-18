# ADR-002: Modular monolith with a persistent investigation entity

- **Status:** Accepted
- **Date:** 2026

## Context

The investigation must survive across sessions, support resumption and preserve every artefact and decision. A frontend state object or chat transcript cannot satisfy that. At the same time, a hackathon prototype should not carry microservice infrastructure overhead.

## Decision

1. Build a **modular monolith**: one FastAPI backend with API, service, repository and core modules, and one `ai/` orchestration package. Boundaries are enforced by module interfaces, not network calls.
2. Model `Investigation` as a **first-class persistent aggregate root** with linked source documents, evidence items, findings, evidence links, historical comparisons, workflow executions, corrective actions, human decisions, follow-up evidence, verification assessments and closure decisions.
3. Keep append-only `HumanDecision`, `ClosureDecision` and `AuditEvent` records.

## Alternatives considered

- **Microservices per workflow** — stronger isolation, but unjustified deployment and consistency cost for a prototype.
- **Frontend-held investigation state** — faster to build, but loses resumability, auditability and traceability.
- **Event-sourced aggregate** — excellent history, but premature complexity for the demonstration.

## Consequences

- Database schema and state transitions are core work in phase 2, before UI features.
- Workflow code must write typed outputs back to the investigation; it cannot keep results only in memory.
- A future worker process can be extracted without changing the investigation contract.

## Scope

Core prototype requirement. Distributed workers and multi-service deployment are future work.
