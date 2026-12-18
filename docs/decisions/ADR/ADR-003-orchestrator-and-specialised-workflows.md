# ADR-003: Single orchestrator with four specialised workflows

- **Status:** Accepted
- **Date:** 2026

## Context

Four reasoning stages are needed: evidence analysis, historical intelligence, corrective-action drafting and verification. Independent agents would each need their own state, would be hard to coordinate, and could bypass human gates. A single prompt doing everything would produce untraceable output.

## Decision

Implement one **Investigation Orchestrator** that owns investigation state, stage dependencies, tool invocation, retries, human gates, execution history and evidence traceability. It coordinates four specialised workflows with typed inputs and outputs:

1. Investigation & Evidence Analysis
2. Historical Intelligence
3. Corrective Action
4. Verification

Workflows call a shared tool registry and a provider-neutral model interface. Observability records stage, status, tools, source references, structured outputs, timestamps, errors and retries — never private chain-of-thought.

## Alternatives considered

- **Independent agents per stage** — more flexibility, but coordination and consistency problems; weak gating.
- **General agent framework with autonomous planning** — useful in production, but opaque and unnecessary for a deterministic demo.
- **One monolithic prompt** — simplest, but no provenance, gating or resumability.

## Consequences

- Workflow contracts and output schemas must be defined before implementation (phase 1).
- Human gates are enforced by the orchestrator and backend services, not by prompts alone.
- A deterministic mock provider can drive the same contracts for a reproducible demo.

## Scope

Core prototype requirement. Adopting a heavier agent framework is future work, not a prototype dependency.
