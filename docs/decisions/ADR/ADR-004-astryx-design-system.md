# ADR-004: Astryx as the frontend design-system direction

- **Status:** Proposed
- **Date:** 2026

## Context

The prototype needs a coherent, accessible component and theming system that supports an expressive intelligence workspace with light/dark modes. Ad-hoc styles would produce inconsistent states and slow the Workbench work. The previous design archive is a useful reference but not an authoritative specification.

## Decision

Use **Astryx** as the intended design-system/component direction: Astryx components, semantic tokens, `defineTheme`-based themes, light/dark tuples and the `Theme` provider. Visual direction is *Expressive Intelligence Workspace — Signal & Depth*, using the given palette seeds as inputs to a semantic palette rather than hardcoded colours.

## Alternatives considered

- **Hand-rolled CSS/component library** — full control, but inconsistent states and higher accessibility risk.
- **Generic component library with a custom theme** — viable, but weaker alignment with the requested design-system direction.
- **Previous design archive styles only** — valuable patterns, but tied to the superseded dashboard-first framing.

## Verification note

At documentation time the Astryx skill was installed and the CLI was found on PATH (CLI/Core 0.7.22); read-only doc commands ran successfully. Astryx has **not** been added to the project, initialised, or tested in an app. No claim of installation or testing in this repository is made.

## Consequences

- Frontend work begins with dependency installation, `astryx init`, template-based pages and theme authoring.
- Components consume semantic tokens; status and relationship colours follow documented rules.
- Both colour modes and all interaction states must be checked before a theme is accepted.

## Scope

Planned prototype direction; no frontend implementation is part of this documentation task.
