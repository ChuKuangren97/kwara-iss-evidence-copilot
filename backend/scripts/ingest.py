"""Ingest the seeded synthetic documents and index historical summaries. Idempotent: only queued documents are
processed, only stale summaries re-embedded. Usage: python -m scripts.ingest

Each document is processed as a supervisor in scope for its facility, so it goes through the same access rules and
audit as an upload. Storage: local backend only; Supabase Storage needs a signed-in user's token (see README).
"""
import pathlib
import sys

import psycopg
from psycopg.rows import dict_row

from app.core.config import settings  # first: importing app makes the repository's ai/ package importable
from ai import providers
from ai.retrieval.search import index_summaries
from app.core.db import act_as
from app.services.documents.service import CONTENT_TYPES, process_stored
from app.services.storage import LocalStorage, storage
from scripts.seed import ROOT, load, sid

SOURCE = ROOT / "data/synthetic/source-documents"


def _supervisor_for(data: dict, facility_key: str) -> str:
    lga = next(f["lga"] for f in data["facilities"] if f["key"] == facility_key)
    return next(u["key"] for u in data["users"] if u["role"] == "supervisor"
                and any(s.get("lga") == lga or s.get("facility") == facility_key for s in u["scopes"]))


def ingest(conn: psycopg.Connection) -> dict[str, str]:
    if not isinstance(storage(), LocalStorage):
        raise RuntimeError("scripts.ingest supports STORAGE_BACKEND=local; upload through the API for Supabase Storage")
    if not SOURCE.is_dir() or not any(SOURCE.iterdir()):
        sys.path.insert(0, str(ROOT / "data/generator"))
        import generate
        generate.generate(SOURCE)
    data, docs = load()
    done = {}
    for d in (d for d in docs if d["seeded"]):
        row = conn.execute("select processing_status, storage_path from iss.source_document where id = %s", [sid(d["key"])]).fetchone()
        if row is None or row["processing_status"] != "queued":
            continue
        content = (SOURCE / d["file_name"]).read_bytes()
        target = pathlib.Path(__file__).resolve().parents[2] / ".storage" / settings.storage_bucket / row["storage_path"]
        if not target.exists():
            LocalStorage().put(row["storage_path"], content, CONTENT_TYPES[d["file_name"].rsplit(".", 1)[-1]], None)
        with conn.transaction():
            act_as(conn, sid(_supervisor_for(data, d["facility"])))
            done[d["key"]] = process_stored(conn, sid(d["key"]), content)
        conn.execute("reset role")
        conn.execute("select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false)")
    with conn.transaction():
        done["summaries_embedded"] = str(index_summaries(conn, providers.embedder(settings), settings.embedding_version))
    return done


if __name__ == "__main__":
    with psycopg.connect(settings.require("migration_database_url"), row_factory=dict_row, autocommit=True) as c:
        for key, status in ingest(c).items():
            print(f"{key}: {status}")
