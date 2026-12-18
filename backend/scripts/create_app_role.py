"""Give the iss_app role a fresh random password and write DATABASE_URL to .env. Prints no secret.

Usage: python -m scripts.create_app_role   (after migrations)
"""
import re
import secrets
from urllib.parse import quote, urlsplit, urlunsplit

import psycopg
from psycopg import sql

from app.core.config import ENV_FILE, settings

owner_url = settings.require("migration_database_url")
password = secrets.token_urlsafe(32)
with psycopg.connect(owner_url, autocommit=True) as c:
    c.execute(sql.SQL("alter role iss_app with login password {}").format(sql.Literal(password)))

# Same host and port; on the Supabase pooler the user name keeps its ".<project-ref>" suffix.
parts = urlsplit(owner_url)
user = "iss_app" + (parts.username[parts.username.index("."):] if "." in parts.username else "")
netloc = f"{user}:{quote(password, safe='')}@{parts.hostname}" + (f":{parts.port}" if parts.port else "")
app_url = urlunsplit(parts._replace(netloc=netloc))

text = ENV_FILE.read_text(encoding="utf-8-sig")
line = f"DATABASE_URL={app_url}"
text = re.sub(r"(?m)^DATABASE_URL=.*$", lambda _: line, text) if re.search(r"(?m)^DATABASE_URL=", text) \
    else text.rstrip("\n") + "\n" + line + "\n"
ENV_FILE.write_text(text, encoding="utf-8")
print("DATABASE_URL written to .env for role", user.split(".")[0])
