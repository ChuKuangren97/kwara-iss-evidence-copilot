"""evidence.compare + findings.classify: deterministic checks over structured observations.

Input items: {id, text, location, period, document_type, structured}. Output: EvidenceAnalysisOutput (contract).
The checks report what the records say and where they disagree or fall short; they never conclude what is true.
"""
from collections import defaultdict

PROBLEM = {"unavailable", "unreliable"}
DOC = {"supervision_checklist": "checklist", "supervision_report": "report", "follow_up_record": "follow-up record"}


def _topic(t: str) -> str:
    return t.replace("_", " ")


def _kind(item: dict) -> str:
    return DOC.get(item["document_type"], item["document_type"].replace("_", " "))


def _doc(item: dict) -> str:
    return f"{item['period']} {_kind(item)}"


def _link(role: str, rationale: str, item: dict | None = None, expected: str | None = None) -> dict:
    return {"role": role, "rationale": rationale, "evidence_item_id": str(item["id"]) if item else None,
            "expected_evidence": expected}


def contradictions(items: list[dict]) -> list[dict]:
    groups = defaultdict(list)
    for it in items:
        s = it["structured"]
        if s.get("topic") and s.get("status"):
            groups[(it["period"], s["topic"])].append(it)
    out = []
    for (period, topic), group in sorted(groups.items()):
        ok = [i for i in group if i["structured"]["status"] == "available"]
        bad = [i for i in group if i["structured"]["status"] in PROBLEM]
        if not ok or not bad or {i["source_document_id"] for i in ok} == {i["source_document_id"] for i in bad}:
            continue
        a, b = ok[0], bad[0]
        out.append({
            "classification": "contradictory_evidence",
            "statement": f"For {period}, the {_kind(a)} records {_topic(topic)} as available, but the {_kind(b)} records it "
                         f"as {b['structured']['status']}.",
            "why_it_matters": "Records for the same round disagree, so neither can be relied on alone to judge the current situation.",
            "next_step": f"Verify {_topic(topic)} directly at the next visit and reconcile the two records.",
            "evidence_links": [_link("supports", f"States {_topic(topic)} is {b['structured']['status']} ({b['location']}).", b),
                               _link("contradicts", f"States {_topic(topic)} is available ({a['location']}).", a)]})
    return out


def recurrence(items: list[dict]) -> list[dict]:
    by_topic = defaultdict(dict)
    for it in sorted(items, key=lambda i: (i["period"], i["document_type"] != "supervision_report")):
        s = it["structured"]
        if s.get("topic") and s.get("status") in PROBLEM:
            by_topic[s["topic"]].setdefault(it["period"], it)  # one record per round, reports first
    out = []
    for topic, per_round in sorted(by_topic.items()):
        if len(per_round) < 2:
            continue
        rounds = " and ".join(sorted(per_round))
        out.append({
            "classification": "potential_risk",
            "statement": f"Problems with {_topic(topic)} are recorded in {rounds}.",
            "why_it_matters": "A problem recorded in more than one round may not have been resolved by earlier action.",
            "next_step": f"Confirm whether the {_topic(topic)} problem is ongoing and what has been done since the first record.",
            "evidence_links": [_link("supports", f"{_doc(i)} records {_topic(topic)} as {i['structured']['status']} "
                                                 f"({i['location']}).", i) for _, i in sorted(per_round.items())]})
    return out


def unsupported_claims_and_gaps(items: list[dict]) -> list[dict]:
    out = []
    for it in items:
        s = it["structured"]
        expected = s.get("absent_evidence")
        if s.get("claims_completion"):
            out.append({
                "classification": "unverified_claim",
                "statement": f"The {_doc(it)} records a corrective action as completed, without supporting evidence.",
                "why_it_matters": "Reported completion is not independent verification that the problem was fixed.",
                "next_step": "Obtain evidence that the action was carried out and check whether the problem is resolved.",
                "evidence_links": [_link("supports", f"Records the action as completed ({it['location']}).", it),
                                   _link("missing", "No supporting record is among the linked evidence.",
                                         expected=expected or "Documentary evidence that the action was completed")]})
        elif expected:
            out.append({
                "classification": "missing_evidence",
                "statement": f"The {_doc(it)} states that no {expected} was available.",
                "why_it_matters": "Without this evidence the related claim or repair cannot be confirmed.",
                "next_step": f"Request the {expected} or verify the work directly at the next visit.",
                "evidence_links": [_link("supports", f"States the evidence was not available ({it['location']}).", it),
                                   _link("missing", "Expected evidence named in the record.", expected=expected)]})
    return out


def analyse(items: list[dict]) -> dict:
    findings = contradictions(items) + recurrence(items) + unsupported_claims_and_gaps(items)
    limitations = ["Only the evidence linked to this investigation was analysed.",
                   "Findings describe what the records state; they do not establish what happened."]
    if not findings:
        limitations.append("No contradictions, recurrences or evidence gaps were detected in the linked evidence.")
    return {"findings": findings, "limitations": limitations}
