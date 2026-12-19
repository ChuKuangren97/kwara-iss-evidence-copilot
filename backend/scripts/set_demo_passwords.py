"""Give the seeded synthetic demo users a password for real Supabase Auth sign-in.
Usage: set DEMO_USER_PASSWORD (12+ characters) in the environment, then python -m scripts.set_demo_passwords

Runs as the database owner, touches only the seeded demo accounts, and stores only the bcrypt hash. The password is
never printed or written anywhere.
"""
import os

import psycopg

from app.core.config import settings
from scripts.seed import load, sid


def set_passwords(conn: psycopg.Connection, password: str) -> int:
    if len(password) < 12:
        raise SystemExit("DEMO_USER_PASSWORD must be set to at least 12 characters")
    users = load()[0]["users"]
    for u in users:
        uid = sid(u["key"])
        conn.execute("update auth.users set encrypted_password = extensions.crypt(%s, extensions.gen_salt('bf')), "
                     "updated_at = now() where id = %s", [password, uid])
        # Supabase Auth signs in email users through their identity record.
        conn.execute("""insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
                        values (%s, %s, jsonb_build_object('sub', %s::text, 'email', %s::text, 'email_verified', true), 'email',
                                now(), now(), now())
                        on conflict (provider_id, provider) do nothing""", [str(uid), uid, str(uid), u["email"]])
    return len(users)


if __name__ == "__main__":
    with psycopg.connect(settings.require("migration_database_url")) as c:
        print(f"passwords set for {set_passwords(c, os.environ.get('DEMO_USER_PASSWORD', ''))} synthetic demo users")
