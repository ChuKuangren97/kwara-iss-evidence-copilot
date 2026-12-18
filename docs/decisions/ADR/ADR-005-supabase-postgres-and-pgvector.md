# ADR-005: Supabase PostgreSQL, Storage and pgvector for evidence and provenance

- **Status:** Proposed
- **Date:** 2026

## Context

The system needs relational integrity for investigations and audit records, vector similarity for historical case retrieval, object storage for source documents, and row-level access control. It also needs to be quick to stand up for a hackathon.

## Decision

Use managed **Supabase PostgreSQL** with **pgvector** for similarity retrieval, **Supabase Storage** for uploaded source documents and **Supabase Auth** for demo users. Manage schema with SQLAlchemy models and Alembic migrations under `supabase/migrations/`; enforce critical constraints and RLS in the database and repeat checks in backend services.

## Alternatives considered

- **SQLite** — simplest locally, but weak for RLS, concurrent access and vector scale.
- **Separate vector database** — powerful, but an extra service to operate and synchronise; unnecessary at prototype scale.
- **Document database** — flexible, but poor fit for strict traceability and audit constraints.

## Consequences

- Evidence and historical similarity live in one system of record; source files remain in Storage with path references only.
- Database tests must cover constraints, RLS and seed integrity.
- pgvector indexes are planned, not yet created.

## Scope

Core prototype requirement. Managed Supabase is assumed; no external credentials or configured project are present in the repository.
