"""cases.compare (deterministic templates): compare a confirmed finding with a retrieved, de-identified summary.

Says what is similar and what differs, and never infers that a shared cause exists or that a past intervention
would work here.
"""
from ai.agent.contracts import caveat
from ai.providers import _tokens

METHOD = "templates-v1"


def compare(finding: dict, case: dict) -> dict:
    shared = sorted(set(_tokens(finding["statement"])) & set(_tokens(" ".join(
        str(case[f]) for f in ("issue_summary", "context", "contributing_factors")))))
    category = case["issue_category"].replace("_", " ")
    outcome = case["documented_outcome"] or "No outcome is documented, so whether it worked is unknown."
    if case["intervention"]:
        transfer = (f"Previous intervention: {case['intervention']} Documented outcome: {outcome} This is a reference "
                    "for discussion only. It is not shown to suit this facility, because the contributing factors here "
                    "have not been established.")
    else:
        transfer = "No previous intervention is recorded, so transferability cannot be assessed."
    return {
        "finding_id": str(finding["finding_id"]), "historical_case_id": str(case["id"]), "similarity_score": case["score"],
        "similarity": f"Both concern {category}." + (f" Shared terms: {', '.join(shared[:8])}." if shared else ""),
        "differences": (f"The historical case ({case['reference']}, {case['period']}) records: {case['contributing_factors']} "
                        f"Its context was: {case['context']} The current evidence does not establish a cause, and this "
                        "facility's context has not been compared in detail."),
        "transferability_assessment": transfer,
        "similarity_confidence": "medium" if case["score"] >= 0.5 else "low",
        "causation_caveat": caveat(),
    }
