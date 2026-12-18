import pathlib

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

ENV_FILE = pathlib.Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, env_ignore_empty=True, extra="ignore")

    database_url: SecretStr | None = None            # restricted iss_app role, used by the API
    migration_database_url: SecretStr | None = None  # owner; migrations, seeds and tests only
    supabase_url: str | None = None                  # JWT verification keys are read from here
    supabase_publishable_key: SecretStr | None = None
    supabase_secret_key: SecretStr | None = None     # bypasses RLS: never used for user-scoped queries
    log_level: str = "INFO"

    def require(self, *names: str) -> str:
        """Return the first named value, failing with the names (never the values) of any that are missing."""
        missing = [n.upper() for n in names if getattr(self, n) is None]
        if missing:
            raise RuntimeError(f"Missing configuration: {', '.join(missing)}. Set it in {ENV_FILE.name}.")
        value = getattr(self, names[0])
        return value.get_secret_value() if isinstance(value, SecretStr) else value

    def secret_values(self) -> list[str]:
        return [v.get_secret_value() for v in vars(self).values() if isinstance(v, SecretStr)]


settings = Settings()
