# ADR-001: AI-centred investigative platform

- **Status:** Accepted
- **Date:** 2026

## Context

The earlier direction described a supervision dashboard with an AI assistant attached. That framing risks presenting the product as conventional healthcare administration and hides its distinctive value: coordinated AI workflows that investigate evidence and produce traceable, reviewable findings and actions.

## Decision

ISS Evidence & Action Copilot is an **AI-centred investigative intelligence platform**. The Investigation Workbench is the primary experience. The Overview and other workspaces support the investigative lifecycle: initiate → ingest → analyse → compare history → draft action → human review → verification → human closure.

The product is not described as a chatbot, general-purpose assistant, static analytics dashboard or healthcare management system.

Clarification at acceptance: the lifecycle above is abbreviated. Human finding review happens between analysis and history comparison (see [data model](../../data-model.md#4-lifecycle-states)). The decision is unchanged.

## Alternatives considered

1. **Dashboard-first with an AI panel** — familiar to reviewers, but reduces AI to decoration and loses the evidence trail.
2. **Conversational assistant** — simple to demo, but conversation is a poor persistent record of findings, decisions and verification.
3. **Investigative platform** — chosen: makes the AI workflow the substance of the product while keeping humans in control.

## Consequences

- Every feature must be justifiable against the investigative lifecycle.
- The data model centres on a persistent investigation (ADR-002).
- Documentation and UI terminology must consistently use investigation, finding, evidence link, action and verification.

## Scope

Required for the hackathon prototype; this is the product definition, not a future enhancement.
