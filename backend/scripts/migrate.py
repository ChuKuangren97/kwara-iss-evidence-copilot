"""Apply supabase/migrations/*.sql in name order, once each. Usage: python -m scripts.migrate"""
import pathlib

import psycopg
from psycopg.rows import tuple_row

from app.core.config import settings

MIGRATIONS = pathlib.Path(__file__).resolve().parents[2] / "supabase" / "migrations"


def migrate(conn: psycopg.Connection) -> list[str]:
    """Apply pending migrations, each in its own transaction (a savepoint if the caller already has one)."""
    conn.execute("create schema if not exists iss")
    conn.execute("create table if not exists iss.schema_migrations "
                 "(name text primary key, applied_at timestamptz not null default now())")
    done = {name for (name,) in conn.cursor(row_factory=tuple_row).execute("select name from iss.schema_migrations")}
    applied = []
    for path in sorted(MIGRATIONS.glob("*.sql")):
        if path.name in done:
            continue
        with conn.transaction():
            conn.execute(path.read_text(encoding="utf-8"))
            conn.execute("insert into iss.schema_migrations (name) values (%s)", [path.name])
        applied.append(path.name)
    return applied


if __name__ == "__main__":
    with psycopg.connect(settings.require("migration_database_url"), autocommit=True) as c:
        print("applied:", migrate(c) or "nothing pending")
