# Frontend Design System

**Status: in use.** The frontend uses `@astryxdesign/core` 0.7.29 with a local `signal` theme (`frontend/src/themes/signal/`) that extends the neutral theme and generates its palette from the seeds below, in light and dark modes. The serif display face, glass effects and evidence-relationship colours described here are not yet implemented.

## 1. Direction: Expressive Intelligence Workspace — Signal & Depth

The interface should feel like a sophisticated investigative intelligence workspace: dimensional, expressive, contemporary and readable. It is **not** a generic government portal, a conventional analytics dashboard, or a dashboard with an AI chat panel appended.

The Investigation Workbench sets the visual tone: evidence, findings, workflow activity and decisions are presented as a coherent investigative narrative with clear hierarchy and explicit trust signals.

- **Signal:** colour and depth indicate state, agency and evidence relationships — active workflow stage, confirmed vs hypothetical findings, verified vs unverified outcomes.
- **Depth:** layered surfaces, selective glassmorphism, restrained ambient lighting and tactile controls give the workspace dimension without obscuring text.
- **Readability first:** dense narrative and tabular content remain on quiet, opaque surfaces. Effects are applied to navigation, inspectors, dialogs and decision surfaces, never to long prose.

## 2. Astryx as the design-system direction

**Astryx** is the intended component-system and theming foundation.

Official references:

- Repository: <https://github.com/meta/astryx>
- Components: <https://astryx.atmeta.com/components/>
- Theme documentation: <https://astryx.atmeta.com/docs/theme>

### Verified availability status

- The **Astryx skill is installed** and was inspected for this task.
- The **Astryx CLI was found on PATH** (`astryx`, CLI 0.7.22 with Core 0.7.22) and read-only doc commands were run successfully outside a project.
- **Astryx is not installed in this repository.** No `@astryxdesign/core` or `@astryxdesign/cli` dependency exists, `astryx init` has not been run, no theme has been built, and no Astryx page has been scaffolded or tested in this project.

### Planned integration approach

When frontend implementation begins:

1. Add `@astryxdesign/core` and `@astryxdesign/cli` at matching, pinned versions.
2. Run `astryx init` in the frontend project and follow the agent documentation it writes.
3. Start each page from a template using `astryx build` and `astryx template`; do not hand-build pages from scratch.
4. Read component contracts with `astryx component <Name>` before use. Astryx conventions noted in the installed skill: text-bearing components such as Buttons, Badges, Tabs and Tokens take `label`; booleans start with `is` or `has`; inputs take `value` and `onChange`.
5. Define the project theme in a theme file using `defineTheme` and wrap the app once with the generated `Theme` provider. Rebuild the theme with `astryx theme build` after each change.
6. Verify both colour modes and all component states before considering a theme change complete.

These are plans, not completed steps.

## 3. Palette seeds and semantic tokens

Initial colour seeds (starting points, not hardcoded application colours):

| Seed | Hex |
| --- | --- |
| Midnight | `#17243B` |
| Electric blue | `#4263EB` |
| Aqua | `#16B8A6` |
| Coral | `#FF806B` |
| Amber | `#F2B75D` |
| Cloud | `#EEF1FA` |

These seeds should feed a coordinated palette from which **semantic tokens** are derived. Components consume semantic tokens, never raw hex values.

Planned semantic token groups:

| Group | Examples |
| --- | --- |
| Surfaces | `--color-background-canvas`, `--color-background-surface`, `--color-background-raised`, `--color-background-inset` |
| Text | `--color-text-primary`, `--color-text-secondary`, `--color-text-on-accent`, `--color-text-muted` |
| Accent and agency | `--color-accent`, `--color-accent-strong`, `--color-accent-soft` |
| Status | `--color-status-confirmed`, `--color-status-warning`, `--color-status-error`, `--color-status-verified` |
| Evidence relationships | `--color-relation-retrieved`, `--color-relation-contradictory`, `--color-relation-historical`, `--color-relation-suggested` |
| Borders and focus | `--color-border`, `--color-border-strong`, `--color-focus` |
| Spacing and sizing | `--spacing-*`, `--size-element-*` |
| Type and motion | type scale tokens, `--motion-duration-*`, `--motion-easing-*` |

Astryx themes support light/dark tuples, for example a semantic token mapped as `[lightValue, darkValue]`. Both modes are required, including hover, focus, disabled and selected states.

Rules of use:

- Status colour is a secondary signal; a word always carries the meaning (for example "Unverified outcome").
- Evidence-relationship colours are scoped to the graph and its legend; the rest of the product keeps a restrained palette.
- Colour alone never conveys classification, status or relationship.

## 4. Typography

- A serif display face for investigation titles, findings and summary figures; a clean sans face for UI and dense text; a monospace face for references, tool names, timestamps and counts.
- Fluid, clamped type scale with a limited set of steps.
- Headings are hierarchical and balanced; long prose is measure-limited for readability.
- Exact families and scale will be fixed when the theme is authored; no typography is implemented now.

## 5. Components and interaction patterns

Use Astryx components for buttons, badges, tokens, tabs, dialogs, inputs and navigation. Domain components built on top of them:

- **Finding card** — classification, statement, why-it-matters, next step, evidence count and review action.
- **Evidence item / source reference** — extracted text, source metadata, extraction status and confidence.
- **Workflow activity item** — stage, status, tools, timing and decision summary; no private reasoning.
- **Case comparison matrix** — current case vs historical cases, with differences and transferability notes.
- **Action proposal panel** — owner, deadline, criteria, verification evidence and approval controls.
- **Verification assessment panel** — criterion-by-criterion result, gaps and closure control.
- **Investigation timeline** — audit-event projection of the persistent investigation.
- **Evidence relationship graph** — typed nodes and links with a text-equivalent connection index.

Required states for each interactive component: default, hover, focus, active, disabled, loading, empty, error and success. Dialogs require focus management and a visible label; consequential actions require explicit confirmation or reason.

## 6. Responsive and accessible layout

- Semantic landmarks, skip link, visible focus indicators and accessible names for icon-only controls.
- Progressive disclosure: summary first, evidence and technical detail behind native disclosure controls or inspectors.
- Responsive reflow from wide desktop to compact mobile with no horizontal scrolling of primary content.
- Dense tables may scroll horizontally within their own container; navigation and reading surfaces must not.
- `prefers-reduced-motion` collapses decorative animation.
- The graph has a keyboard-accessible equivalent: a structured connection index and node inspector.

## 7. Data visualisation patterns

- One visual grammar across Overview and Reports: facility/LGA comparisons, issue trends, verification outcomes and evidence completeness.
- Use consistent scales, labels and status colours; never rely on colour alone.
- Empty, partial and unavailable data states are explicit — an unknown value is shown as unknown, not zero.
- Graph links are distinguished by colour, pattern and weight together, with a legend and text index.

## 8. Relationship to the previous design reference

The archive `ISS-Evidence-Copilot-Platform(design last).zip` was inspected as a **reference** for prior design decisions (editorial layout, ink/teal/paper identity, disclosure patterns, evidence graph conventions and responsive behaviour). It is **not** an authoritative specification for the new direction. Useful patterns may be carried forward; the dashboard-first framing is superseded by the AI-centred investigative model described here and in [architecture](../architecture.md).
