"""Workflow A (evidence analysis), B (historical intelligence) and C (corrective action drafting): typed input in, validated output out.

Persistence and execution history belong to the backend; these functions only read what the caller may see.
With no live model (llm is None) the deterministic tools produce the output; a live model receives the same
evidence and tool results. Either way the output is checked against the contract and its references.
"""
import json
import pathlib
from datetime import date

import psycopg

from ai.agent.contracts import InvalidOutput, definition, require_known, strict_definition, validate
from ai.retrieval import search
from ai.tools import actions as action_tools
from ai.tools import cases as case_tools
from ai.tools import evidence as evidence_tools
from ai.tools import verification as verification_tools

PROMPTS = pathlib.Path(__file__).parent / "prompts"


def _prompt(name: str) -> str:
    return (PROMPTS / f"{name}.v1.md").read_text(encoding="utf-8")


def evidence_items(conn: psycopg.Connection, ids: list) -> list[dict]:
    return conn.execute("""select e.id, e.extracted_text as text, e.location_reference as location, e.structured,
                                  e.source_document_id, d.supervision_period as period, d.document_type
                           from iss.evidence_item e join iss.source_document d on d.id = e.source_document_id
                           where e.id = any(%s) order by d.supervision_period, d.document_type, e.created_at, e.id""",
                        [ids]).fetchall()


def _call(trace: list | None, tool: str, inp: dict, out: dict) -> None:
    """Note one tool call (references only, never content) for the caller to record as execution history."""
    if trace is not None:
        trace.append({"tool": tool, "input": inp, "output": out})


def _analysis_request(inp: dict, items: list[dict], checks: dict) -> tuple:
    payload = {"objective": inp["objective"], "reviewer_instructions": inp["reviewer_instructions"],
               "evidence": [{k: (str(v) if k in ("id", "source_document_id") else v) for k, v in i.items()} for i in items],
               "deterministic_checks": checks}
    return (_prompt("evidence_analysis"), json.dumps(payload), "EvidenceAnalysisOutput",
            strict_definition("EvidenceAnalysisOutput"))


def analysis_request(conn: psycopg.Connection, inp: dict) -> tuple:
    """What a live model is sent, so the caller can ask it before opening the transaction that records the run."""
    items = evidence_items(conn, inp["evidence_item_ids"])
    return _analysis_request(inp, items, evidence_tools.analyse(items))


def evidence_analysis(conn: psycopg.Connection, inp: dict, llm, trace: list | None = None) -> dict:
    validate("EvidenceAnalysisInput", inp)
    items = evidence_items(conn, inp["evidence_item_ids"])
    _call(trace, "evidence.retrieve", {"source_document_ids": inp["source_document_ids"]},
          {"evidence_item_ids": [str(i["id"]) for i in items]})
    out = evidence_tools.analyse(items)
    _call(trace, "evidence.compare", {"evidence_items": len(items)},
          {"findings": len(out["findings"]), "classifications": sorted({f["classification"] for f in out["findings"]})})
    if llm is not None:
        out = llm.complete_json(*_analysis_request(inp, items, out))
    validate("EvidenceAnalysisOutput", out)
    used = {l["evidence_item_id"] for f in out["findings"] for l in f["evidence_links"] if l["evidence_item_id"]}
    require_known("evidence items", used, set(inp["evidence_item_ids"]))
    if not all(any(l["evidence_item_id"] for l in f["evidence_links"]) for f in out["findings"]):
        raise InvalidOutput("A finding cites no supplied evidence")
    return out


def historical_intelligence(conn: psycopg.Connection, inp: dict, llm, embedder, version: str,
                            trace: list | None = None) -> dict:
    validate("HistoricalIntelligenceInput", inp)
    r = inp["retrieval"]
    comparisons, retrieved, considered, limitations = [], {}, 0, []
    for finding in inp["findings"]:
        matches, considered = search.cases(conn, embedder, version, finding["statement"], inp["supervision_period"],
                                           r["top_k"], r["min_similarity"], r["issue_category"])
        retrieved[str(finding["finding_id"])] = {str(m["id"]): m for m in matches}
        _call(trace, "cases.retrieve", {"finding_id": str(finding["finding_id"]), "top_k": r["top_k"],
                                        "min_similarity": r["min_similarity"]},
              {"historical_case_ids": [str(m["id"]) for m in matches], "candidates_considered": considered})
        if not matches:
            limitations.append(f"No sufficiently similar shared case was found for finding {finding['finding_id']}.")
        comparisons += [case_tools.compare(finding, m) for m in matches]
    _call(trace, "cases.compare", {"findings": len(inp["findings"])}, {"comparisons": len(comparisons)})
    out = {"comparisons": comparisons, "limitations": limitations or ["Comparisons use de-identified summaries only."],
           "retrieval": {"embedding_provider": embedder.provider, "embedding_model": embedder.model,
                         "embedding_version": version, "candidates_considered": considered}}
    if llm is not None:
        payload = {"findings": inp["findings"], "candidates": {f: [{k: (str(v) if k == "id" else v) for k, v in m.items()}
                                                                  for m in ms.values()] for f, ms in retrieved.items()},
                   "draft": out}
        out = llm.complete_json(_prompt("historical_intelligence"), json.dumps(payload, default=str),
                                "HistoricalIntelligenceOutput", definition("HistoricalIntelligenceOutput"))
    validate("HistoricalIntelligenceOutput", out)
    for c in out["comparisons"]:
        match = retrieved.get(c["finding_id"], {}).get(c["historical_case_id"])
        if match is None or abs(match["score"] - c["similarity_score"]) > 0.001:
            require_known("case comparisons", {c["historical_case_id"]}, set())
    return out


def corrective_action(conn: psycopg.Connection, inp: dict, llm, trace: list | None = None) -> dict:
    validate("CorrectiveActionInput", inp)
    ids = [f["finding_id"] for f in inp["findings"]]
    rows = conn.execute("select id, why_it_matters from iss.finding where id = any(%s::uuid[])", [ids]).fetchall()
    why = {str(r["id"]): r["why_it_matters"] for r in rows}
    links = conn.execute("""select id, finding_id, role, rationale, expected_evidence, evidence_item_id
                            from iss.evidence_link where finding_id = any(%s::uuid[]) order by role, id""", [ids]).fetchall()
    _call(trace, "evidence.retrieve", {"finding_ids": ids}, {"evidence_link_ids": [str(l["id"]) for l in links]})
    comparisons = conn.execute("""select c.id, c.finding_id, c.similarity_score::float8 as similarity_score, c.similarity,
                                    c.differences, c.transferability_assessment, s.issue_summary, s.intervention,
                                    s.documented_outcome
                                  from iss.case_comparison c
                                  join iss.historical_case_summary s on s.historical_case_id = c.historical_case_id
                                  where c.id = any(%s::uuid[]) order by c.id""", [inp["comparison_ids"]]).fetchall()
    findings = [{**f, "why_it_matters": why[f["finding_id"]],
                 "links": [l for l in links if str(l["finding_id"]) == f["finding_id"]]} for f in inp["findings"]]
    out = {"actions": [action_tools.draft(f, [c for c in comparisons if str(c["finding_id"]) == f["finding_id"]], date.today())
                       for f in findings],
           "limitations": ["Roles and deadlines are suggested defaults; a supervisor must check capacity and ownership."]}
    if llm is not None:
        payload = {"today": date.today().isoformat(), "findings": findings, "comparisons": comparisons, "draft": out}
        out = llm.complete_json(_prompt("corrective_action"), json.dumps(payload, default=str), "CorrectiveActionOutput",
                                definition("CorrectiveActionOutput"))
    validate("CorrectiveActionOutput", out)
    if not out["actions"]:
        raise InvalidOutput("No action was drafted")
    for a in out["actions"]:
        require_known("findings", {a["finding_id"]}, set(ids))
        require_known("evidence links", set(a["evidence_link_ids"]),
                      {l["id"] for l in links if str(l["finding_id"]) == a["finding_id"]})
        require_known("case comparisons", set(a["informed_by_comparison_ids"]),
                      {c["id"] for c in comparisons if str(c["finding_id"]) == a["finding_id"]})
        if a["deadline"] < date.today().isoformat():
            raise InvalidOutput("A proposed deadline is in the past")
    _call(trace, "actions.draft", {"findings": len(findings), "comparisons": len(comparisons)}, {"actions": len(out["actions"])})
    return out


def verification(conn: psycopg.Connection, inp: dict, llm, trace: list | None = None) -> dict:
    validate("VerificationInput", inp)
    assessments, payload = [], []
    for action in inp["actions"]:
        items = conn.execute("""select e.id, e.extracted_text as text, e.structured, d.document_type
                                from iss.evidence_item e join iss.source_document d on d.id = e.source_document_id
                                where e.id = any(%s::uuid[]) order by e.id""", [action["follow_up_evidence_item_ids"]]).fetchall()
        original = conn.execute("""select f.classification, f.statement, e.structured from iss.finding f
                                   left join iss.evidence_link l on l.finding_id = f.id
                                   left join iss.evidence_item e on e.id = l.evidence_item_id where f.id = %s""",
                                [action["finding_id"]]).fetchall()
        topics = {o["structured"]["topic"] for o in original if o["structured"] and o["structured"].get("topic")}
        _call(trace, "evidence.retrieve", {"action_id": action["action_id"]}, {"evidence_item_ids": [str(i["id"]) for i in items]})
        assessments.append(verification_tools.assess(action, items, topics, original[0]["classification"]))
        payload.append({**action, "finding": original[0]["statement"], "follow_up": items})
    out = {"assessments": assessments, "limitations": [verification_tools.CAVEAT]}
    if llm is not None:
        out = llm.complete_json(_prompt("verification"), json.dumps({"actions": payload, "draft": out}, default=str),
                                "VerificationOutput", definition("VerificationOutput"))
    validate("VerificationOutput", out)
    if sorted(a["action_id"] for a in out["assessments"]) != sorted(a["action_id"] for a in inp["actions"]):
        raise InvalidOutput("Output does not assess each action exactly once")
    known = {a["action_id"]: a for a in inp["actions"]}
    for a in out["assessments"]:
        asked = known[a["action_id"]]
        require_known("criteria", {r["criterion_id"] for r in a["criteria_results"]}, {c["id"] for c in asked["success_criteria"]})
        require_known("follow-up evidence", {i for r in a["criteria_results"] for i in r["evidence_item_ids"]},
                      set(asked["follow_up_evidence_item_ids"]))
    _call(trace, "verification.assess", {"actions": len(inp["actions"])}, {"assessments": len(out["assessments"])})
    return out
