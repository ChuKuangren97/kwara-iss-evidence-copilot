"""Workflow A (evidence analysis) and B (historical intelligence): typed input in, validated output out.

Persistence and execution history belong to the backend; these functions only read what the caller may see.
With no live model (llm is None) the deterministic tools produce the output; a live model receives the same
evidence and tool results. Either way the output is checked against the contract and its references.
"""
import json
import pathlib

import psycopg

from ai.agent.contracts import definition, require_known, validate
from ai.retrieval import search
from ai.tools import cases as case_tools
from ai.tools import evidence as evidence_tools

PROMPTS = pathlib.Path(__file__).parent / "prompts"


def _prompt(name: str) -> str:
    return (PROMPTS / f"{name}.v1.md").read_text(encoding="utf-8")


def evidence_items(conn: psycopg.Connection, ids: list) -> list[dict]:
    return conn.execute("""select e.id, e.extracted_text as text, e.location_reference as location, e.structured,
                                  e.source_document_id, d.supervision_period as period, d.document_type
                           from iss.evidence_item e join iss.source_document d on d.id = e.source_document_id
                           where e.id = any(%s) order by d.supervision_period, d.document_type, e.created_at, e.id""",
                        [ids]).fetchall()


def evidence_analysis(conn: psycopg.Connection, inp: dict, llm) -> dict:
    validate("EvidenceAnalysisInput", inp)
    items = evidence_items(conn, inp["evidence_item_ids"])
    out = evidence_tools.analyse(items)
    if llm is not None:
        payload = {"objective": inp["objective"], "reviewer_instructions": inp["reviewer_instructions"],
                   "evidence": [{k: (str(v) if k in ("id", "source_document_id") else v) for k, v in i.items()} for i in items],
                   "deterministic_checks": out}
        out = llm.complete_json(_prompt("evidence_analysis"), json.dumps(payload), "EvidenceAnalysisOutput",
                                definition("EvidenceAnalysisOutput"))
    validate("EvidenceAnalysisOutput", out)
    used = {l["evidence_item_id"] for f in out["findings"] for l in f["evidence_links"] if l["evidence_item_id"]}
    require_known("evidence items", used, set(inp["evidence_item_ids"]))
    return out


def historical_intelligence(conn: psycopg.Connection, inp: dict, llm, embedder, version: str) -> dict:
    validate("HistoricalIntelligenceInput", inp)
    r = inp["retrieval"]
    comparisons, retrieved, considered, limitations = [], {}, 0, []
    for finding in inp["findings"]:
        matches, considered = search.cases(conn, embedder, version, finding["statement"], inp["supervision_period"],
                                           r["top_k"], r["min_similarity"], r["issue_category"])
        retrieved[str(finding["finding_id"])] = {str(m["id"]): m for m in matches}
        if not matches:
            limitations.append(f"No sufficiently similar shared case was found for finding {finding['finding_id']}.")
        comparisons += [case_tools.compare(finding, m) for m in matches]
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
