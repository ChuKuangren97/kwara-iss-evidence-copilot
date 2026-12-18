"""Document upload, extraction into evidence, and evidence review. Every read and write runs as the caller (RLS)."""
import hashlib
import re
import uuid
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

from ai.extraction import documents as reader
from ai.extraction import observations
from ai.providers import embedder as make_embedder
from ai.retrieval.search import embed_evidence
from app.core.config import settings
from app.core.errors import ApiError, not_found
from app.services.common import cursor_clause, page, require_role
from app.services.storage import storage

MAX_BYTES = 10 * 1024 * 1024
CONTENT_TYPES = {"pdf": "application/pdf",
                 "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                 "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}


def _passages(file_name: str, data: bytes) -> tuple[str, list[dict]]:
    if len(data) > MAX_BYTES:
        raise ApiError(422, "unsupported_file", "File is larger than 10 MB")
    try:
        return reader.kind_of(file_name, data), reader.read(file_name, data)
    except reader.UnsupportedFile as e:
        raise ApiError(422, "unsupported_file", str(e)) from None


def _store_evidence(conn: psycopg.Connection, document_id: UUID, kind: str, passages: list[dict]) -> str:
    """Insert one evidence item per passage, embed them, and return the document's processing status."""
    rows, low = [], False
    for p in passages:
        structured, confidence = observations.structure(p)
        low |= confidence < 0.7
        rows.append(conn.execute("""insert into iss.evidence_item (source_document_id, observation_type, extracted_text,
                                      location_reference, extraction_status, extraction_confidence, structured, extraction_method)
                                    values (%s, %s, %s, %s, 'extracted', %s, %s, %s) returning id, extracted_text""",
                                 [document_id, p["observation_type"], p["text"], p["location"], confidence,
                                  Jsonb(structured), f"{kind}-reader+{observations.METHOD}"]).fetchone())
    embed_evidence(conn, make_embedder(settings), settings.embedding_version, rows)
    # Low-confidence structuring is kept and usable, but flagged for a person to check.
    return "needs_review" if low else "indexed"


def upload(conn: psycopg.Connection, user: dict, token: str | None, facility_id: UUID, document_type: str, period: str,
           file_name: str, data: bytes) -> dict:
    require_role(user, "supervisor")
    if not conn.execute("select 1 from iss.facility where id = %s", [facility_id]).fetchone():
        raise not_found("Facility")
    kind, passages = _passages(file_name, data)
    document_id = uuid.uuid4()
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", file_name)[-120:]
    path = f"{facility_id}/{document_id}/{safe_name}"
    conn.execute("""insert into iss.source_document (id, facility_id, document_type, supervision_period, file_name, storage_path,
                      processing_status, content_hash, uploaded_by) values (%s, %s, %s, %s, %s, %s, 'extracting', %s, %s)""",
                 [document_id, facility_id, document_type, period, file_name, path, hashlib.sha256(data).hexdigest(), user["id"]])
    # Stored last before extraction: a storage failure rolls the whole upload back.
    storage().put(path, data, CONTENT_TYPES[kind], token)
    status = _store_evidence(conn, document_id, kind, passages)
    conn.execute("update iss.source_document set processing_status = %s where id = %s", [status, document_id])
    conn.execute("select iss.record_audit(null, 'source_document.uploaded', 'source_document', %s, %s)",
                 [document_id, Jsonb({"facility_id": str(facility_id), "status": status})])
    return get(conn, document_id)


def process_stored(conn: psycopg.Connection, document_id: UUID, data: bytes) -> str:
    """Extract a document already registered (seeded, or failed and being reprocessed) from its stored bytes."""
    doc = get(conn, document_id)
    if doc["processing_status"] not in ("queued", "failed"):
        raise ApiError(409, "invalid_transition", f"Document is {doc['processing_status']}")
    try:
        kind, passages = _passages(doc["file_name"], data)
    except ApiError:
        conn.execute("update iss.source_document set processing_status = 'failed' where id = %s", [document_id])
        raise
    status = _store_evidence(conn, document_id, kind, passages)
    conn.execute("update iss.source_document set processing_status = %s, content_hash = coalesce(content_hash, %s) where id = %s",
                 [status, hashlib.sha256(data).hexdigest(), document_id])
    return status


def reprocess(conn: psycopg.Connection, user: dict, token: str | None, document_id: UUID) -> dict:
    require_role(user, "supervisor")
    doc = get(conn, document_id)
    process_stored(conn, document_id, storage().get(doc["storage_path"], token))
    return get(conn, document_id)


def get(conn: psycopg.Connection, document_id: UUID) -> dict:
    row = conn.execute("select * from iss.source_document where id = %s", [document_id]).fetchone()
    if not row:
        raise not_found("Document")
    return row


def content(conn: psycopg.Connection, token: str | None, document_id: UUID) -> tuple[dict, bytes]:
    doc = get(conn, document_id)  # RLS first: out-of-scope documents are never fetched
    return doc, storage().get(doc["storage_path"], token)


def list_documents(conn: psycopg.Connection, cursor: str | None, limit: int, facility_id: UUID | None) -> dict:
    where, args = cursor_clause(cursor)
    if facility_id:
        where += " and facility_id = %s"
        args.append(facility_id)
    return page(conn.execute(f"select * from iss.source_document where true{where} order by id limit %s",
                             [*args, limit + 1]).fetchall(), limit)


def list_evidence(conn: psycopg.Connection, cursor: str | None, limit: int, facility_id=None, source_document_id=None,
                  q: str | None = None, review_status: str | None = None) -> dict:
    where, args = cursor_clause(cursor)
    where = where.replace(" id >", " e.id >")
    for clause, value in (("d.facility_id = %s", facility_id), ("e.source_document_id = %s", source_document_id),
                          ("e.human_review_status = %s", review_status)):
        if value is not None:
            where += f" and {clause}"
            args.append(value)
    if q:
        where += " and e.extracted_text ilike %s"
        args.append("%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
    rows = conn.execute(f"""select e.* from iss.evidence_item e join iss.source_document d on d.id = e.source_document_id
                            where true{where} order by e.id limit %s""", [*args, limit + 1]).fetchall()
    return page(rows, limit)


def get_evidence(conn: psycopg.Connection, evidence_id: UUID) -> dict:
    row = conn.execute("select * from iss.evidence_item where id = %s", [evidence_id]).fetchone()
    if not row:
        raise not_found("Evidence item")
    return row


def review_evidence(conn: psycopg.Connection, user: dict, evidence_id: UUID, decision: str, corrected_text: str | None,
                    rationale: str) -> dict:
    """verify / flag change the review status; correct adds a superseding item and keeps the original."""
    require_role(user, "supervisor")
    item = get_evidence(conn, evidence_id)
    if conn.execute("select 1 from iss.evidence_item where supersedes_id = %s", [evidence_id]).fetchone():
        raise ApiError(409, "invalid_transition", "This item has been superseded; review the newer version")
    if decision == "correct":
        if not corrected_text or not corrected_text.strip():
            raise ApiError(422, "validation_error", "corrected_text is required to correct an item")
        structured, _ = observations.structure({"text": corrected_text, "observation_type": item["observation_type"],
                                                "source": {}})
        new = conn.execute("""insert into iss.evidence_item (source_document_id, supersedes_id, observation_type, extracted_text,
                                location_reference, extraction_status, extraction_confidence, human_review_status, structured,
                                extraction_method) values (%s, %s, %s, %s, %s, 'extracted', 1, 'edited_needs_confirmation', %s, 'human')
                              returning id, extracted_text""",
                           [item["source_document_id"], evidence_id, item["observation_type"], corrected_text.strip(),
                            item["location_reference"], Jsonb(structured)]).fetchone()
        embed_evidence(conn, make_embedder(settings), settings.embedding_version, [new])
        result_id = new["id"]
    else:
        conn.execute("update iss.evidence_item set human_review_status = %s where id = %s",
                     ["human_verified" if decision == "verify" else "flagged", evidence_id])
        result_id = evidence_id
    conn.execute("select iss.record_audit(null, 'evidence_item.reviewed', 'evidence_item', %s, %s)",
                 [evidence_id, Jsonb({"decision": decision, "rationale": rationale, "result_id": str(result_id)})])
    return get_evidence(conn, result_id)
