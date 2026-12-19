"""Source-document storage. Supabase Storage is called with the caller's own access token, so its policies
(facility scope, supervisors upload) apply; the secret key is never used. Local storage is for development and tests:
it enforces nothing itself, so callers must check access through the database first (the services always do)."""
import pathlib

import httpx

from app.core.config import settings
from app.core.errors import ApiError

LOCAL_ROOT = pathlib.Path(__file__).resolve().parents[3] / ".storage"


class LocalStorage:
    def put(self, path: str, data: bytes, content_type: str, token: str | None) -> None:
        target = LOCAL_ROOT / settings.storage_bucket / path
        if target.exists():
            raise ApiError(409, "conflict", "A stored file already exists at this path")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    def get(self, path: str, token: str | None) -> bytes:
        target = LOCAL_ROOT / settings.storage_bucket / path
        if not target.is_file():
            raise ApiError(404, "not_found", "Stored file not found")
        return target.read_bytes()


class SupabaseStorage:
    def __init__(self, client: httpx.Client | None = None):
        self.base = settings.require("supabase_url").rstrip("/") + "/storage/v1/object"
        self.key = settings.require("supabase_publishable_key")
        self.client = client or httpx.Client(timeout=60)

    def _headers(self, token: str | None) -> dict:
        if not token:
            raise ApiError(403, "forbidden", "Original files can be downloaded only by a signed-in account")
        return {"apikey": self.key, "Authorization": f"Bearer {token}"}

    def _check(self, r: httpx.Response) -> httpx.Response:
        if r.status_code in (401, 403):
            raise ApiError(403, "forbidden", "Storage refused access")
        if r.status_code == 404 or (r.status_code == 400 and "not_found" in r.text):
            raise ApiError(404, "not_found", "Stored file not found")
        if r.status_code == 409 or (r.status_code == 400 and "Duplicate" in r.text):
            raise ApiError(409, "conflict", "A stored file already exists at this path")
        if r.status_code >= 400:
            raise ApiError(502, "internal_error", f"Storage error {r.status_code}")
        return r

    def put(self, path: str, data: bytes, content_type: str, token: str | None) -> None:
        self._check(self.client.post(f"{self.base}/{settings.storage_bucket}/{path}", content=data,
                                     headers={**self._headers(token), "Content-Type": content_type, "x-upsert": "false"}))

    def get(self, path: str, token: str | None) -> bytes:
        return self._check(self.client.get(f"{self.base}/authenticated/{settings.storage_bucket}/{path}",
                                           headers=self._headers(token))).content


def storage():
    if settings.storage_backend == "supabase":
        return SupabaseStorage()
    if settings.storage_backend == "local":
        return LocalStorage()
    raise RuntimeError(f"Unknown STORAGE_BACKEND: {settings.storage_backend}")
