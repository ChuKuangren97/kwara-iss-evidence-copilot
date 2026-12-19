# Configuration

**Status:** the database variables are in use since Phase 2. Nothing has called OpenRouter. No credential belongs in this repository, a chat or a log.

Values live in a local `.env` file, which `.gitignore` excludes, and later in the host's secret settings. A `.env.example` with empty values is added with the first application code.

## 1. Supabase

A hosted project exists and its credentials are held by the project owner.

| Variable | Used by | Secret | Notes |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Backend, frontend | No | Project URL. The API requires it: tokens must be signed by `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`, carry that issuer, audience `authenticated`, `sub` and `exp` |
| `SUPABASE_PUBLISHABLE_KEY` | Frontend (sign-in) | No | `sb_publishable_…`; row-level security still applies |
| `SUPABASE_SECRET_KEY` | Backend only | **Yes** | `sb_secret_…`; **bypasses row-level security**. Not used by the application; reserved for one-off administration such as setting demo-user sign-in |
| `SUPABASE_DB_PASSWORD` | Migrations | **Yes** | Database owner password |
| `MIGRATION_DATABASE_URL` | Migrations, seeds and tests only | **Yes** | Owner connection string |
| `DATABASE_URL` | Backend at runtime | **Yes** | Connection string for the restricted `iss_app` role, which neither owns tables nor bypasses row-level security. Written to `.env` by `python -m scripts.create_app_role`, which sets a new random password each run |

Direct database connections use IPv6 unless the project has the IPv4 add-on. On an IPv4-only network use the shared pooler in **session mode** (port 5432). See [Supabase connection documentation](https://supabase.com/docs/guides/database/connecting-to-postgres) and [API keys](https://supabase.com/docs/guides/api/api-keys).

The frontend build receives only the URL and publishable key, as `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`, with no `VITE_` prefix (frontend/vite.config.ts lists both). Never give any other value a `VITE_` prefix: Vite puts those in the browser bundle.

### Frontend and local sign-in

The frontend reads the repository's `.env`, but its Vite configuration exposes only `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `VITE_*` names to the browser bundle; every other value stays out of it. The browser calls the API at the same origin (`/api/v1`), and Vite forwards that to FastAPI on port 8000 (`API_PROXY_TARGET` overrides it).

| Variable | Used by | Secret | Notes |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Frontend | No | Default `/api/v1` |
| `DEV_AUTH_PASSWORD` | `scripts.dev_auth` only | Local only | Password for the local sign-in emulator, 8+ characters. Never read by the API |
| `DEMO_USER_PASSWORD` | `scripts.set_demo_passwords` only | **Yes** | Read from the terminal environment, not stored; sets the demo users' Supabase Auth password (bcrypt hash only) |

`scripts.dev_auth` serves Supabase Auth's password sign-in and signing-key endpoints on `127.0.0.1:54321` for the seeded synthetic users, with keys generated in memory. With `SUPABASE_URL` pointed at it, the backend's token checks are unchanged. It is a development tool and must never be a deployed backend's `SUPABASE_URL`.

## 2. Document storage

| Variable | Default | Notes |
| --- | --- | --- |
| `STORAGE_BACKEND` | `local` | `supabase` stores files in the private `source-documents` bucket using the **caller's own token** and the publishable key, so Storage policies enforce facility scope; the secret key is not used. `local` writes to the git-ignored `.storage/` folder and is for development and tests only |
| `STORAGE_BUCKET` | `source-documents` | Created by migration 0005 |

## 3. AI provider

| Variable | Initial value | Secret | Notes |
| --- | --- | --- | --- |
| `LLM_PROVIDER` | `mock` (default) | No | `openrouter` for a live model. `mock` runs the deterministic rules and templates, recorded as provider `mock` |
| `LLM_MODEL` | No default | No | Needed when `LLM_PROVIDER=openrouter`; must support structured output. Free models end in `:free`. Only evidence analysis uses it |
| `LLM_REASONING_EFFORT` | Not set | No | `low` for models that reason before answering, to keep a run within the request time limit |
| `EMBEDDING_PROVIDER` | `mock` (default) | No | `openrouter` for `thenlper/gte-base`. `mock` is feature hashing (`mock-hashing-768`), not a semantic model |
| `EMBEDDING_MODEL` | `thenlper/gte-base` | No | |
| `EMBEDDING_DIMENSIONS` | `768` | No | Must equal the database column. A provider returning another length fails the call; the database rejects any other length |
| `EMBEDDING_VERSION` | `1` | No | Input recipe version |
| `OPENROUTER_API_KEY` | (local only) | **Yes** | Backend only; required when either provider is `openrouter` |

Checked against public pages: OpenRouter's [embedding model list](https://openrouter.ai/api/v1/embeddings/models) includes `thenlper/gte-base` and describes 768-dimensional vectors with a 512-token context; the [model card](https://huggingface.co/thenlper/gte-base) states the same and is English only. **No authenticated request has been made**, so the key, the request format and the returned vector length are untested. The adapter checks every returned vector is 768 long.

Changing the provider or model follows the [re-embedding strategy](data-model.md#7-historical-similarity-retrieval). Text sent for embedding or generation leaves the system, so only synthetic data is permitted.
