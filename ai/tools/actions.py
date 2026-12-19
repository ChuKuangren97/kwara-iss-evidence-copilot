"""actions.draft (deterministic templates): one draft corrective action for each human-confirmed finding.

Drafts are proposals to discuss. Historical cases are named as context only, never as proof that something works here.
"""
from datetime import date, timedelta

METHOD = "drafts-v1"

# classification -> (action lead-in, responsible role, days to deadline, success criterion, verification evidence)
TEMPLATES = {
    "contradictory_evidence": ("Check the site and correct the records that disagree", "LGA M&E officer", 14,
                               "One dated, signed record states the current condition and supersedes the conflicting ones",
                               "A dated site-visit checklist and photograph showing the actual condition"),
    "missing_evidence": ("Locate or produce the missing record and file it", "Facility in-charge", 14,
                         "The expected record is filed and linked to this investigation",
                         "The dated record itself"),
    "incomplete_evidence": ("Complete the partial record", "Facility in-charge", 14,
                            "The record answers every point it left open", "The completed, dated and signed record"),
    "unverified_claim": ("Verify on site that the reported work was carried out", "LGA M&E officer", 21,
                         "Independent observation confirms or refutes the reported completion",
                         "An invoice or maintenance log, plus a dated photograph taken during the visit"),
    "potential_risk": ("Agree and carry out a fix for the recurring problem", "Facility in-charge", 30,
                       "The problem is not recorded at the next supervision round",
                       "The next round's checklist and a dated photograph"),
}
DEFAULT = ("Address the confirmed issue", "Facility in-charge", 30, "The issue is not recorded at the next supervision round",
           "A dated record and photograph from a follow-up visit")


def draft(finding: dict, comparisons: list[dict], today: date) -> dict:
    lead, role, days, criterion, evidence = TEMPLATES.get(finding["classification"], DEFAULT)
    expected = "; ".join(l["expected_evidence"] for l in finding["links"] if l["expected_evidence"])
    used = sorted(comparisons, key=lambda c: -c["similarity_score"])[:2]
    context = (f" {len(used)} similar past case{'s were' if len(used) > 1 else ' was'} retrieved for context; this does not "
               "show that the same intervention will work here.") if used else " No similar past case informed this draft."
    return {
        "finding_id": str(finding["finding_id"]),
        "proposed_action": f"{lead}: {finding['statement']}",
        "responsible_role": role,
        "deadline": (today + timedelta(days=days)).isoformat(),
        "success_criteria": [{"id": "c1", "text": criterion},
                             {"id": "c2", "text": "The completion date is recorded and the result is checked independently"}],
        "required_verification_evidence": evidence + (f". Also: {expected}" if expected else ""),
        "rationale": f"A person confirmed this finding. {finding['why_it_matters']}{context}",
        "evidence_link_ids": [str(l["id"]) for l in finding["links"]],
        "informed_by_comparison_ids": [str(c["id"]) for c in used],
    }
