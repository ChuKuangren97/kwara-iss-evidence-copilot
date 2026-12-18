# Synthetic Demonstration Dataset

**Status: generated.** `data/generator/generate.py` writes the ten files reproducibly (byte-identical on every run); seeds and `scripts.ingest` load them. Everything described here is **fictional** and must be labelled synthetic. It contains no Kwara State statistics, government records, patient data or real people, and assumes no access to any government system.

## 1. When it is prepared

| Phase | Work |
| --- | --- |
| 1 | This specification |
| 2 | Source documents, manifests, expected results and seed records |
| 3 onwards | Used by ingestion, retrieval, workflows and evaluation |

## 2. Places and people

| LGA (fictional) | Facilities (fictional) |
| --- | --- |
| Demo LGA North | Demo PHC 01, Demo PHC 02 |
| Demo LGA Central | Demo PHC 03, Demo PHC 04 |
| Demo LGA South | Demo PHC 05 |

| User | Role | Scope |
| --- | --- | --- |
| Demo Supervisor A | `supervisor` | Demo LGA North |
| Demo Supervisor B | `supervisor` | Demo LGA Central and South |
| Demo Reviewer | `reviewer` | Demo PHC 02 |
| Demo Admin | `administrator` | All |

Demo Supervisor A has no scope over Demo PHC 04, so S5 demonstrates controlled sharing: A sees only the de-identified summary, while Supervisor B can open the original.

Supervision periods are `2026-R1`, `2026-R2` and `2026-R3`. People in documents appear only as roles, for example "facility in-charge".

## 3. Scenarios

| # | Scenario | Content | Expected result |
| --- | --- | --- | --- |
| S1 | Recurring issue | Demo PHC 02 water supply: unavailable in R1, recorded as improved in R2, disputed in R3. A similar water problem at Demo PHC 04 appears only through S5's shared summary | Recurrence surfaced with references to each record |
| S2 | Contradictory observations | Demo PHC 02, R3: checklist says water available; narrative says unreliable supply persists | `contradictory_evidence` with one `supports` and one `contradicts` link. No conclusion that there is no water |
| S3 | Unsupported completion | Demo PHC 02: an R1 action is recorded as complete with no supporting evidence | A separate `unverified_claim` finding |
| S4 | Missing evidence | Demo PHC 02, R3: no repair record or photograph for the reported water point fix | `missing_evidence` naming the expected record |
| S5 | Cross-facility similarity, previous action and outcome | Historical case at Demo PHC 04 (`2026-R1`): pump failure, maintenance arrangement put in place, follow-up in `2026-R2` showing supply restored, with evidence | Retrieved for S1 as a shared, de-identified summary with differences (pump failure is not established at PHC 02) and the causation caveat |
| S6 | Dissimilar case | Historical case at Demo PHC 05 about an unrelated record-keeping gap | Not retrieved, or ranked low |
| S7 | Investigation awaiting review | New investigation on Demo PHC 02 for `2026-R3`, evidence linked | Runs live to the finding and action gates |
| S8 | Follow-up outcome | Follow-up record for the approved S7 action: two dated water checks and a log entry, but no record covering reliability over time | `partially_resolved`: availability met, reliability `insufficient_evidence` |

The proposed action for S7 is to verify availability and reliability of water at the next visit, record supporting evidence, reconcile the checklist and narrative, and update the earlier action. It remains a proposal until a supervisor approves it.

## 4. Files

| Location | Contents |
| --- | --- |
| `data/synthetic/source-documents/` | Text-based PDF and DOCX files (XLSX for checklists), each headed "SYNTHETIC DEMONSTRATION DATA" |
| `data/synthetic/manifests/` | One entry per document: facility, period, type, scenario IDs |
| `data/synthetic/expected-results/` | Expected observations, classifications, links, retrievals and outcomes per scenario |
| `data/generator/` | Script that produces the documents, if hand-writing them is not enough |
| `supabase/seed/` | LGAs, facilities, users, scopes, historical cases and their de-identified summaries |

S8's follow-up document is held back from seeding and uploaded during the demonstration. All stored records have `is_synthetic = true`, and every screen and export shows the synthetic-data notice.
