"""Load the synthetic dataset. Idempotent: fixed IDs, upserts for reference data, insert-once for investigations.

Usage: python -m scripts.seed
"""
import json
import pathlib
import uuid

import psycopg
from psycopg.types.json import Jsonb

from app.core.config import settings

ROOT = pathlib.Path(__file__).resolve().parents[2]
NAMESPACE = uuid.UUID("5f0c7c1e-1b7e-4c35-9d0a-1f0c0d1e5eed")
DEIDENTIFIED_AT = "2026-12-18T09:00:00Z"


def sid(key: str) -> uuid.UUID:
    """Stable ID for a dataset key, so every run produces the same records."""
    return uuid.uuid5(NAMESPACE, key)


def load() -> tuple[dict, list[dict]]:
    data = json.loads((ROOT / "supabase/seed/dataset.json").read_text(encoding="utf-8"))
    docs = json.loads((ROOT / "data/synthetic/manifests/documents.json").read_text(encoding="utf-8"))["documents"]
    return data, docs


def seed(conn: psycopg.Connection) -> None:
    data, docs = load()
    x = conn.execute
    for l in data["lgas"]:
        x("insert into iss.lga (id, name) values (%s, %s) on conflict (id) do update set name = excluded.name",
          [sid(l["key"]), l["name"]])
    for f in data["facilities"]:
        x("""insert into iss.facility (id, lga_id, name, facility_type) values (%s, %s, %s, %s)
             on conflict (id) do update set name = excluded.name, facility_type = excluded.facility_type""",
          [sid(f["key"]), sid(f["lga"]), f["name"], f["facility_type"]])
    for u in data["users"] + [data["public_demo_user"]]:  # the public demo identity gets no password script
        # Demo identities get no password here; sign-in is set up separately so no credential lives in the repo.
        x("""insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
               email_confirmed_at, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
             values (%s, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', %s,
               '{"provider":"email","providers":["email"]}', '{}', now(), now(), now(), '', '', '', '')
             on conflict (id) do nothing""", [sid(u["key"]), u["email"]])
        x("""insert into iss.app_user (id, display_name, role) values (%s, %s, %s)
             on conflict (id) do update set display_name = excluded.display_name, role = excluded.role""",
          [sid(u["key"]), u["display_name"], u["role"]])
        x("delete from iss.user_scope where user_id = %s", [sid(u["key"])])
        for s in u["scopes"]:
            x("insert into iss.user_scope (user_id, lga_id, facility_id) values (%s, %s, %s)",
              [sid(u["key"]), sid(s["lga"]) if "lga" in s else None, sid(s["facility"]) if "facility" in s else None])
    for d in (d for d in docs if d["seeded"]):
        # Storage paths start with the facility id: Storage policies scope access by that first segment.
        x("""insert into iss.source_document (id, facility_id, document_type, supervision_period, file_name, storage_path)
             values (%s, %s, %s, %s, %s, %s)
             on conflict (id) do update set storage_path = excluded.storage_path
             where iss.source_document.processing_status = 'queued'""",
          [sid(d["key"]), sid(d["facility"]), d["document_type"], d["supervision_period"], d["file_name"],
           f"{sid(d['facility'])}/{sid(d['key'])}/{d['file_name']}"])
    for h in data["historical_cases"]:
        s = h["summary"]
        x("""insert into iss.historical_case (id, facility_id, title) values (%s, %s, %s)
             on conflict (id) do update set title = excluded.title""", [sid(h["key"]), sid(h["facility"]), h["title"]])
        for d in h["documents"]:
            x("insert into iss.historical_case_source values (%s, %s) on conflict do nothing", [sid(h["key"]), sid(d)])
        x("""insert into iss.historical_case_summary (historical_case_id, reference, facility_type, issue_category, issue_summary,
               context, contributing_factors, period, intervention, documented_outcome, sharing_status, deidentified_by, deidentified_at)
             values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
             on conflict (historical_case_id) do update set reference = excluded.reference, facility_type = excluded.facility_type,
               issue_category = excluded.issue_category, issue_summary = excluded.issue_summary, context = excluded.context,
               contributing_factors = excluded.contributing_factors, period = excluded.period, intervention = excluded.intervention,
               documented_outcome = excluded.documented_outcome, sharing_status = excluded.sharing_status,
               deidentified_by = excluded.deidentified_by, deidentified_at = excluded.deidentified_at""",
          [sid(h["key"]), s["reference"], s["facility_type"], s["issue_category"], s["issue_summary"], s["context"],
           s["contributing_factors"], s["period"], s["intervention"], s["documented_outcome"], s["sharing_status"],
           sid(s["deidentified_by"]), DEIDENTIFIED_AT])
    for i in data["investigations"]:
        iid, fac = sid(i["key"]), next(f for f in data["facilities"] if f["key"] == i["facility"])
        new = x("""insert into iss.investigation (id, reference, facility_id, lga_id, objective, supervision_period, created_by)
                   values (%s, %s, %s, %s, %s, %s, %s) on conflict (id) do nothing returning id""",
                [iid, i["reference"], sid(fac["key"]), sid(fac["lga"]), i["objective"], i["supervision_period"],
                 sid(i["created_by"])]).fetchone()
        if new:  # first load only: link sources and move to evidence_collection, as the lifecycle would
            for d in i["sources"]:
                x("insert into iss.investigation_source (investigation_id, source_document_id, link_reason, linked_by) "
                  "values (%s, %s, %s, %s)", [iid, sid(d), "Seeded demonstration source", sid(i["created_by"])])
            x("update iss.investigation set status = 'evidence_collection' where id = %s", [iid])


if __name__ == "__main__":
    with psycopg.connect(settings.require("migration_database_url")) as c, c.transaction():
        seed(c)
    print("seeded synthetic dataset")
