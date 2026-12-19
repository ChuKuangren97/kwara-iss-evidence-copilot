from fastapi.testclient import TestClient

from app.core import auth
from app.main import app


def test_health_reports_the_runnable_workflows(monkeypatch):
    monkeypatch.setattr(auth.settings, "supabase_url", "http://127.0.0.1:9")  # startup checks it is configured; never called here
    with TestClient(app) as client:
        body = client.get("/health").json()
    assert body == {"status": "ok", "database": "ok", "workflows": ["evidence_analysis", "historical_intelligence", "corrective_action", "verification"]}
