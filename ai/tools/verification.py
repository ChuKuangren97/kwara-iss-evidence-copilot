"""verification.assess (deterministic rules): compare follow-up observations with the confirmed finding.

The rules read only what follow-up records say about the finding's topic and whether that record is a supervision
record rather than the facility's own report. They do not read criterion text and cannot confirm that a submitted
file is the record that was missing, so those cases stay insufficient_evidence for a person to judge.
"""
METHOD = "verify-v1"
INDEPENDENT = ("supervision_report", "supervision_checklist")
CAVEAT = "Rules compare reported condition and source type only; a person must judge whether each criterion is met."


def assess(action: dict, items: list[dict], topics: set[str], classification: str) -> dict:
    subject = ", ".join(sorted(t.replace("_", " ") for t in topics)) or "the issue"
    relevant = [i for i in items if i["structured"].get("topic") in topics and i["structured"].get("status")]
    if classification == "missing_evidence":
        relevant = []
        condition = ("insufficient_evidence", "Rules cannot establish that a submitted file is the record that was missing.", [])
        gap = "A person must check that the submitted file is the expected record."
    elif not items:
        condition = ("insufficient_evidence", "No follow-up evidence has been submitted.", [])
        gap = "No follow-up evidence has been submitted for this action."
    elif not relevant:
        condition = ("insufficient_evidence", f"The follow-up passages do not report the state of {subject}.", [])
        gap = f"No follow-up passage reports the current state of {subject}."
    else:
        gap = None
    good = [i for i in relevant if i["structured"]["status"] == "available"]
    bad = [i for i in relevant if i["structured"]["status"] != "available"]
    independent = [i for i in good if i["document_type"] in INDEPENDENT]
    ids = lambda rows: [str(r["id"]) for r in rows]

    if relevant and bad:
        condition = ("not_met", f"Follow-up still records a problem with {subject}" +
                     (", alongside passages that say otherwise." if good else "."), ids(bad))
        gap = f"A follow-up record still reports a problem with {subject}."
    elif relevant:
        condition = ("met", f"Follow-up records {subject} as available.", ids(good))

    independence = (("met", "A supervision record, not only the facility's own report, shows the condition.", ids(independent))
                    if independent and not bad else
                    ("insufficient_evidence", "No independent supervision record confirms the result.", []))
    gaps = [gap] if gap else []
    if condition[0] == "met" and independence[0] != "met":
        gaps.append("The reported result has not been checked independently.")

    results = []
    for n, criterion in enumerate(action["success_criteria"]):
        result, why, cited = condition if n == 0 else independence
        results.append({"criterion_id": criterion["id"], "result": result, "rationale": why, "evidence_item_ids": cited})

    if not relevant:
        outcome = "insufficient_evidence"
    elif all(r["result"] == "met" for r in results):
        outcome = "resolved"
    elif bad and not good:
        outcome = "unresolved"
    else:
        outcome = "partially_resolved"
    return {"action_id": str(action["action_id"]), "outcome": outcome, "criteria_results": results, "unresolved_gaps": gaps}
