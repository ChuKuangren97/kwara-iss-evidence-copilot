"""Semantic retrieval with pgvector. Runs as the calling user, so row-level security decides what is searchable:
historical summaries are visible only when shared (or in scope), evidence only within facility scope."""
import hashlib

import psycopg

from ai.providers import vector_literal

SUMMARY_FIELDS = ("issue_category", "issue_summary", "context", "contributing_factors")  # intervention and outcome are not embedded
_SUMMARY_HASH = ("encode(sha256(convert_to(concat_ws(E'\\n', " + ", ".join(SUMMARY_FIELDS) + "), 'UTF8')), 'hex')")


def content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def summary_text(row: dict) -> str:
    return "\n".join(row[f] for f in SUMMARY_FIELDS)


def _meta(embedder, version: str) -> list:
    return [embedder.provider, embedder.model, version]


def embed_evidence(conn: psycopg.Connection, embedder, version: str, items: list[dict]) -> None:
    if not items:
        return
    for item, vector in zip(items, embedder.embed([i["extracted_text"] for i in items])):
        conn.execute("""update iss.evidence_item set embedding = %s::extensions.vector, embedding_provider = %s, embedding_model = %s,
                        embedding_version = %s, embedding_content_hash = %s, embedded_at = now() where id = %s""",
                     [vector_literal(vector), *_meta(embedder, version), content_hash(item["extracted_text"]), item["id"]])


def index_summaries(conn: psycopg.Connection, embedder, version: str) -> int:
    """Embed summaries that have no current embedding for this provider, model, version and content. Owner/system job."""
    stale = conn.execute(f"""select * from iss.historical_case_summary
                             where embedding is null or embedding_provider <> %s or embedding_model <> %s
                                or embedding_version <> %s or embedding_content_hash <> {_SUMMARY_HASH}""",
                         _meta(embedder, version)).fetchall()
    for row, vector in zip(stale, embedder.embed([summary_text(r) for r in stale]) if stale else []):
        conn.execute("""update iss.historical_case_summary set embedding = %s::extensions.vector, embedding_provider = %s,
                        embedding_model = %s, embedding_version = %s, embedding_content_hash = %s, embedded_at = now()
                        where historical_case_id = %s""",
                     [vector_literal(vector), *_meta(embedder, version), content_hash(summary_text(row)), row["historical_case_id"]])
    return len(stale)


def cases(conn: psycopg.Connection, embedder, version: str, query: str, before_period: str, top_k: int, min_similarity: float,
          issue_category: str | None = None) -> tuple[list[dict], int]:
    """Visible summaries from earlier periods, embedded with the same model and current content, ranked by cosine
    similarity. Returns (matches above the threshold, number of candidates considered)."""
    vector = vector_literal(embedder.embed([query])[0])
    rows = conn.execute(f"""select historical_case_id as id, reference, facility_type, issue_category, issue_summary, context,
                                   contributing_factors, period, intervention, documented_outcome,
                                   1 - (embedding operator(extensions.<=>) %s::extensions.vector) as score
                            from iss.historical_case_summary
                            where embedding is not null and embedding_provider = %s and embedding_model = %s
                              and embedding_version = %s and embedding_content_hash = {_SUMMARY_HASH}
                              and period < %s and (%s::text is null or issue_category = %s)
                            order by score desc""",
                        [vector, *_meta(embedder, version), before_period, issue_category, issue_category]).fetchall()
    return [dict(r, score=round(float(r["score"]), 3)) for r in rows if r["score"] >= min_similarity][:top_k], len(rows)


def evidence(conn: psycopg.Connection, embedder, version: str, query: str, document_ids: list, top_k: int = 10) -> list[dict]:
    vector = vector_literal(embedder.embed([query])[0])
    rows = conn.execute("""select id, source_document_id, extracted_text, location_reference,
                                  1 - (embedding operator(extensions.<=>) %s::extensions.vector) as score
                           from iss.evidence_item
                           where source_document_id = any(%s) and embedding is not null and embedding_provider = %s
                             and embedding_model = %s and embedding_version = %s
                           order by score desc limit %s""", [vector, document_ids, *_meta(embedder, version), top_k]).fetchall()
    return [dict(r, score=round(float(r["score"]), 3)) for r in rows]
