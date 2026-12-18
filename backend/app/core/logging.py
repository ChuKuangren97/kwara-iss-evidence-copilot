import logging
import re

from app.core.config import settings

# Connection strings can appear in driver errors; their password part is masked even if not a known setting.
_DSN_PASSWORD = re.compile(r"(://[^:/@\s]+:)[^@\s]+@")


class RedactSecrets(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        message = _DSN_PASSWORD.sub(r"\1***@", record.getMessage())
        for secret in settings.secret_values():
            message = message.replace(secret, "***")
        record.msg, record.args = message, None
        return True


def setup_logging() -> None:
    handler = logging.StreamHandler()
    handler.addFilter(RedactSecrets())
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    logging.basicConfig(level=settings.log_level, handlers=[handler], force=True)
