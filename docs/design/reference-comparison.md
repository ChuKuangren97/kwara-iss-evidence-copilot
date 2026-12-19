# Reference design comparison

The design authority is `ISS-Evidence-Copilot-Platform(design last).zip`. Astryx is how it is built; the reference decides how it looks and what it shows.

## What the archive contains

The archive holds three generations of the design. Only one is wired to `index.html`:

| Generation | Files | Status |
| --- | --- | --- |
| Signal (current) | `index.html`, `signal.css`, `signal-pages.css`, `signal-core.js`, `signal-data.js`, `signal-views-a/b/c.js`, `signal-events.js`, the screenshot | Loaded by `index.html`. It defines Overview, Investigations, Workbench, Historical Intelligence, Corrective Actions, Verification, Evidence Library and Reports. |
| Lifecycle extension | `signal-lifecycle.css`, `signal-lifecycle-data.js`, `signal-lifecycle-workbench.js`, `signal-lifecycle-ops.js` | Built against Signal, but **not loaded by `index.html`**. It adds an investigation Setup page, a Live run view (pause, resume, cancel), per-finding Approve / Request evidence / Reject, execution history, and a report-first Workbench. |
| Editorial ledger (earlier) | `app.js`, `views-*.js`, `data-*.js`, `events.js`, `styles.css`, `redesign.css`, `materials.css`, `usability.css`, `evidence*.css`, `DESIGN.md` | Superseded visual direction: serif type, a teal palette and a 250 px sidebar. Its UX conventions still apply: next-step callouts, disclosure levels, a text alternative for the graph, and "completed is not verified". |

The app follows Signal. Where Signal has only a stub, it takes the lifecycle extension's composition:

- **Investigation setup.** Signal's "Start investigation" opens an empty dialog with no form. The only designed form is the lifecycle Setup page, so the New Investigation screen follows that page and does not use a dialog.
- **Workbench header controls.** The New run button, execution history and review counts come from the lifecycle extension.

## Screen by screen

| Screen | Reproduced from the reference | Data behind it | Shown as unavailable, and why |
| --- | --- | --- | --- |
| Shell | Sidebar, brand, find field, group labels, active gradient, footer chip, top bar, breadcrumbs, global search, 64 px icon rail | The footer chip shows the backend's `/health`: whether it is up and the workflows it reports as runnable. Nav counts are real. | Bell: no notification source exists. Corrective Actions, Verification and Reports are marked with their phase. |
| Overview | Header, two actions, four metric tiles with a sparkline, activity line chart, issue-distribution donut, facility comparison, verification-outcomes bar, recent-cases table with a Priority column, critical findings, activity feed | All figures are defined in `src/features/dashboard/figures.ts` and tested in `tests/figures.test.ts`. | Verified resolutions and verification outcomes are shown as "Not yet implemented" (Phase 7). Priority shows "Not recorded". The composite facility score is replaced by real findings awaiting review per facility. Programme report is disabled. |
| Investigations | Two-column case cards, status badge, progress bar, count; the sidebar search drives the list through `?q=` | Live | — |
| New investigation | Lifecycle Setup page: 01 Question, 02 Evidence records (record checklist, select all, clear), sticky actions, "What happens next" panel, error summary | Creates the investigation, links the chosen records with a reason, and opens the Workbench | — |
| Workbench | Header (eyebrow, title, facility and LGA, objective, status, priority, facts row); context rail; tabs for Evidence graph, Timeline, Evidence explorer, Source document and Historical comparison; activity stage rail; compact three-column findings grid | Everything comes from persisted records (below). | Priority and assigned reviewer are "Not recorded" (no such fields). View report is disabled. "Ask a follow-up" is shown disabled (no live model). Finding decisions are disabled until Phase 5. |
| Historical Intelligence | Case list, case relationship network, two-column aligned comparison, four transfer blocks, caveat | `/historical-cases` and the selected investigation's recorded comparisons | Relevance blocks show only for cases a historical run actually retrieved. |
| Evidence Library | Evidence-item table: Ref, Document, Facility/LGA, Period, Observation, Location, Links, Extraction, Verification; search, facility filter, clear | `/evidence`; link counts come from current findings | Upload: the storage integration is not built. |

### How the Workbench maps to the records

- **Evidence graph.** Investigation → linked record (labelled with the link reason) → extracted passage → finding (supports, contradicts, or expected-but-missing) → retrieved past case (AI-suggested similarity). The reference legend had *potential*, *verified* and *unverified*; the data has *supports*, *contradicts* and *missing*. The legend names the real types, using the reference's line styles, plus a dashed red line for contradictions. Selection, dimming, the inspector and the connection index work as in the reference. Navigation follows the earlier build's graph (`events.js`, `views-investigation.js`): drag the empty canvas to pan; −/+ zoom with a percentage; Fit; Reset (100%); a minimap toggle. It adds Ctrl/⌘ + wheel and trackpad-pinch zoom around the pointer; a plain wheel still scrolls the page. Arrow keys and +/−/0 work when the canvas is focused, and choosing a relationship in the index centres it. Signal itself has no graph navigation: its frame is `overflow: hidden`.
- **Source document.** The extracted text of the document in reading order, with the cited passage highlighted (`<mark>`). Alongside it are the linked findings, the source reference (location, extraction method and confidence), the document metadata, the link reason and a download of the original. Extracted text stands in for the page image because the original's layout is not rendered.
- **Evidence explorer.** Shows exactly `attempt.input.evidence_item_ids` from the latest analysis attempt.
- **Historical comparison.** Columns are aligned on five rows: issue, context and contributing factors, previous action, reported outcome, and independent verification. Each comparison then has four separate blocks (why retrieved, similar, different, may transfer) and a "cannot be inferred" caveat.
- **Activity rail.** Stage states come from execution and attempt records only. It shows the recorded tool calls, the attempt history and the next step. Mock output is labelled "Deterministic rules … not an AI model".

## Reference defects corrected

- **Empty dialog on load.** The reference's CSS overrides `hidden`, so its dialog showed on page load.
- **Collapsed table columns.** `tr { display: block }` broke the reference's tables.
- **Icons.** Every nav item used the same clock icon, and the folder icon on cards was oversized.
- **Mobile overflow.** The reference measured 697 px wide at 375 px; every app screen measures 375 px.
- **Text contrast.** `--muted` `#6C7A9C` (4.28:1) and the small success, warning and danger text (3.2–3.9:1) were below 4.5:1. They are darkened within the same hues; dark mode already passed.
- **Graph legibility.** In the reference's narrow centre column the graph scaled to about 55%. It now keeps a minimum width and scrolls sideways.
- **Tab overflow.** The workbench tabs overflowed their bar; they now wrap.

## Typography

- **Metric figures.** The reference sets them in Sora 600 at 32 px. The app rendered exactly that, with no opacity, overlay or font-loading fault. At the owner's request, numeric figures (metric values and the donut total) use `--fw-figure: 700`. Headings keep 600.
- **Faint text came from fading, not from the type:**
  - Disabled buttons were faded twice: Astryx's grey plus a 0.55 opacity.
  - Unretrieved historical cases were drawn at 28% opacity.
  - Disabled sidebar items measured 4:1.
- **The fix.** Disabled buttons now use muted text at full opacity with a dashed outline. Unretrieved cases use a dashed outline. Disabled nav items are `#8E9CC0`, at 6:1.

## Astryx customisation

- **Theme.** The `signal` theme carries the reference colours, fonts, radii and shadows.
- **Reference-specific parts.** Components the reference draws differently (graph, document page, stage rail, cards, tables, setup) use `src/styles/signal.css`, ported from the reference CSS.
- **Overrides.** Astryx buttons are restyled to the reference `.btn`: 38 px default height, and white outlined secondaries.
