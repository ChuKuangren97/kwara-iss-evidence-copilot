import pathlib
import uuid

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

ENV_FILE = pathlib.Path(__file__).resolve().parents[3] / ".env"


PUBLIC_DEMO_USER = uuid.UUID("256b144b-4807-5825-a125-a2692662f98a")  # scripts.seed.sid("public-demo")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, env_ignore_empty=True, extra="ignore")

    database_url: SecretStr | None = None            # restricted iss_app role, used by the API
    migration_database_url: SecretStr | None = None  # owner; migrations, seeds and tests only
    supabase_url: str | None = None                  # JWT verification keys are read from here
    supabase_publishable_key: SecretStr | None = None
    supabase_secret_key: SecretStr | None = None     # bypasses RLS: never used for user-scoped queries
    dev_auth_password: SecretStr | None = None       # scripts.dev_auth only; never read by the API
    log_level: str = "INFO"

    # Model providers: "mock" is deterministic and offline; "openrouter" calls the live API.
    llm_provider: str = "mock"
    llm_model: str | None = None
    llm_reasoning_effort: str | None = None  # e.g. "low", for models that reason before answering
    embedding_provider: str = "mock"
    embedding_model: str = "thenlper/gte-base"
    embedding_dimensions: int = 768
    embedding_version: str = "1"
    openrouter_api_key: SecretStr | None = None

    # Document storage: "supabase" uses Storage with the caller's own token; "local" is for development and tests.
    storage_backend: str = "local"
    storage_bucket: str = "source-documents"

    # Hackathon judging: requests with no Authorization header act as PUBLIC_DEMO_USER, read-only. Off by default.
    public_demo: bool = False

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
