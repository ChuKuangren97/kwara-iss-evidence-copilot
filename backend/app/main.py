from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.v1.routes import router
from app.core import db, errors
from app.core.config import settings
from app.core.logging import setup_logging
from app.services.investigations.workflows import RUNNABLE


@asynccontextmanager
async def lifespan(_: FastAPI):
    setup_logging()
    settings.require("database_url", "supabase_url")  # fail fast, naming only what is missing
    db.open_pool(settings.require("database_url"))
    yield
    db.pool.close()


app = FastAPI(title="ISS Evidence & Action Copilot API", version="0.1.0", lifespan=lifespan)
errors.install(app)
app.include_router(router)


@app.get("/health", tags=["health"])
def health():
    with db.pool.connection() as conn:
        conn.execute("select 1")
    return {"status": "ok", "database": "ok", "workflows": list(RUNNABLE)}  # the workflows this build can run
