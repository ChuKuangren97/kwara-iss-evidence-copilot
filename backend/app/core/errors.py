import logging

import psycopg
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

log = logging.getLogger("app.errors")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: dict | None = None):
        self.status, self.code, self.message, self.details = status, code, message, details


def not_found(what: str) -> ApiError:
    return ApiError(404, "not_found", f"{what} not found")


def _body(code: str, message: str, details: dict | None = None) -> dict:
    return {"error": {"code": code, "message": message, **({"details": details} if details else {})}}


def install(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def api_error(_: Request, e: ApiError):
        return JSONResponse(_body(e.code, e.message, e.details), status_code=e.status)

    @app.exception_handler(RequestValidationError)
    async def validation(_: Request, e: RequestValidationError):
        errors = [{"loc": list(x["loc"]), "msg": x["msg"]} for x in e.errors()]
        return JSONResponse(_body("validation_error", "Request failed validation", {"errors": errors}), status_code=422)

    @app.exception_handler(psycopg.Error)
    async def database(_: Request, e: psycopg.Error):
        # Database rules are the last line of defence; map the ones the contract names.
        text = (e.diag.message_primary or "") if e.diag else ""
        if isinstance(e, psycopg.errors.RaiseException):
            code = text.split(":", 1)[0]
            if code in ("invalid_transition", "gate_not_satisfied", "append_only"):
                return JSONResponse(_body("invalid_transition" if code == "append_only" else code, text), status_code=409)
        if isinstance(e, psycopg.errors.InsufficientPrivilege):
            return JSONResponse(_body("forbidden", "Not permitted"), status_code=403)
        if isinstance(e, psycopg.errors.UniqueViolation):
            return JSONResponse(_body("conflict", "Duplicate record"), status_code=409)
        if isinstance(e, (psycopg.errors.CheckViolation, psycopg.errors.ForeignKeyViolation, psycopg.errors.NotNullViolation)):
            return JSONResponse(_body("validation_error", "Request violates a data rule"), status_code=422)
        log.error("database error %s: %s", type(e).__name__, text)
        return JSONResponse(_body("internal_error", "Unexpected error"), status_code=500)

    from ai.providers import ProviderError

    @app.exception_handler(ProviderError)
    async def provider(_: Request, e: ProviderError):
        log.error("provider error %s", e.code)
        return JSONResponse(_body("internal_error", "A model provider is unavailable", {"provider_error": e.code}), status_code=502)

    @app.exception_handler(Exception)
    async def unexpected(_: Request, e: Exception):
        log.exception("unhandled %s", type(e).__name__)
        return JSONResponse(_body("internal_error", "Unexpected error"), status_code=500)
