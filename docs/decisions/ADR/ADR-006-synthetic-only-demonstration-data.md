# ADR-006: Synthetic-only demonstration data and no assumed integrations

- **Status:** Accepted
- **Date:** 2026

## Context

The prototype concerns primary healthcare supervision. Real supervision records, personnel or patient data are not available and must not be implied. Reviewers could otherwise mistake demonstration output for government statistics or a deployed system.

## Decision

Use only **synthetic** facilities, personnel, records, metrics and outcomes, with `is_synthetic` flags in stored records and visible labelling in the UI. The demonstration dataset is designed as one coherent end-to-end case: five fictional PHCs, three fictional LGAs, multiple supervision periods, a recurring issue, a contradictory report, missing/incomplete evidence, a similar historical case, a previous intervention, a documented follow-up outcome and a new investigation awaiting a decision.

DHIS2, KoboToolbox and government systems are documented as **possible future integrations**, not existing capabilities. No live connection, endorsement, deployment or real-world impact is claimed.

## Alternatives considered

- **Anonymised real records** — not available and still carries privacy and accuracy risk.
- **Live system integration** — out of scope, unavailable and slow to arrange for a hackathon.
- **Unlabelled sample data** — risks being presented as real statistics.

## Consequences

- Seed data must be generated, reviewed and labelled; expected results support evaluation.
- Every screen and export that shows data carries the synthetic-data notice where appropriate.
- Reviewers can judge the workflow without assuming external access.

## Scope

Core prototype requirement. External integrations are future work.
