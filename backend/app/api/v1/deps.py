from typing import Annotated
from uuid import UUID

import psycopg
from fastapi import Depends, Query

from app.core.auth import current_user_id
from app.core.db import get_conn
from app.services.facilities.service import me

# scope="function": the transaction commits when the endpoint returns, before the response is sent.
Conn = Annotated[psycopg.Connection, Depends(get_conn, scope="function")]


def current_user(conn: Conn, user_id: UUID = Depends(current_user_id)) -> dict:
    return me(conn, user_id)


User = Annotated[dict, Depends(current_user)]
Limit = Annotated[int, Query(ge=1, le=100)]
