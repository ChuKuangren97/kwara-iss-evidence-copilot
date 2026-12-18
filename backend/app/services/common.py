from uuid import UUID

from app.core.errors import ApiError

MAX_LIMIT = 100


def require_role(user: dict, *roles: str) -> None:
    if user["role"] not in roles:
        raise ApiError(403, "forbidden", f"Requires role: {', '.join(roles)}")


def page(rows: list[dict], limit: int) -> dict:
    """Rows were fetched ordered by id with limit + 1; the extra row says whether there is a next page."""
    more = len(rows) > limit
    rows = rows[:limit]
    return {"items": rows, "next_cursor": str(rows[-1]["id"]) if more else None}


def cursor_clause(cursor: str | None) -> tuple[str, list]:
    if cursor is None:
        return "", []
    try:
        return " and id > %s", [UUID(cursor)]
    except ValueError:
        raise ApiError(422, "validation_error", "Invalid cursor") from None
