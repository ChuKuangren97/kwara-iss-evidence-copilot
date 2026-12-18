-- ISS Evidence & Action Copilot: tables, constraints and integrity triggers.
-- Everything lives in schema `iss`, which the Supabase Data API does not expose; clients go through the backend.

create extension if not exists vector with schema extensions;
create schema if not exists iss;

create type iss.investigation_status as enum ('initiated','evidence_collection','analysis','finding_review','historical_review',
  'action_proposal','action_approval','action_in_progress','verification','closure_review','paused','closed','cancelled');
create type iss.workflow_name as enum ('evidence_analysis','historical_intelligence','corrective_action','verification');
create type iss.execution_status as enum ('queued','running','completed','failed','cancelled');
create type iss.tool_status as enum ('running','succeeded','failed');
create type iss.finding_classification as enum ('confirmed_finding','contradictory_evidence','missing_evidence',
  'incomplete_evidence','unverified_claim','potential_risk','ai_hypothesis');
create type iss.evidence_role as enum ('supports','contradicts','missing','incomplete');
create type iss.finding_review_status as enum ('pending','confirmed','rejected','more_evidence_requested','further_investigation_requested');
create type iss.evidence_review_status as enum ('unverified','edited_needs_confirmation','human_verified','flagged');
create type iss.processing_status as enum ('queued','extracting','structuring','needs_review','indexed','failed');
create type iss.extraction_status as enum ('extracted','partial','failed');
create type iss.action_status as enum ('proposed','awaiting_approval','approved','returned','rejected','in_progress',
  'awaiting_verification','verified','unresolved');
create type iss.assessment_review_status as enum ('pending','accepted','more_follow_up_requested');
create type iss.verification_outcome as enum ('resolved','partially_resolved','unresolved','insufficient_evidence');
create type iss.closure_outcome as enum ('resolved','partially_resolved','unresolved','insufficient_evidence','no_action_required');
create type iss.confidence as enum ('low','medium','high');
create type iss.user_role as enum ('supervisor','reviewer','administrator');
create type iss.sharing_status as enum ('draft','shared','withdrawn');
create type iss.decision_entity as enum ('finding','corrective_action','verification_assessment','execution_attempt');
create type iss.actor_type as enum ('user','system');

create domain iss.period as text check (value ~ '^[0-9]{4}-R[1-9]$');
create domain iss.nonempty as text check (length(btrim(value)) > 0);

-- Places and people -------------------------------------------------------

create table iss.lga (
  id uuid primary key default gen_random_uuid(),
  name iss.nonempty not null unique,
  is_synthetic boolean not null default true,
  created_at timestamptz not null default now()
);

create table iss.facility (
  id uuid primary key default gen_random_uuid(),
  lga_id uuid not null references iss.lga,
  name iss.nonempty not null unique,
  facility_type iss.nonempty not null,
  is_synthetic boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, lga_id)
);
create index on iss.facility (lga_id);

create table iss.app_user (
  id uuid primary key references auth.users on delete cascade,
  display_name iss.nonempty not null,
  role iss.user_role not null,
  is_demo_user boolean not null default true,
  created_at timestamptz not null default now()
);

create table iss.user_scope (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references iss.app_user on delete cascade,
  lga_id uuid references iss.lga,
  facility_id uuid references iss.facility,
  check (num_nonnulls(lga_id, facility_id) = 1),
  unique nulls not distinct (user_id, lga_id, facility_id)
);

-- Documents and evidence ---------------------------------------------------

create table iss.source_document (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references iss.facility,
  document_type iss.nonempty not null,
  supervision_period iss.period not null,
  file_name iss.nonempty not null,
  storage_path iss.nonempty not null unique,
  processing_status iss.processing_status not null default 'queued',
  review_status iss.evidence_review_status not null default 'unverified',
  content_hash text,  -- null until the file is uploaded (Phase 3)
  uploaded_by uuid references iss.app_user,
  is_synthetic boolean not null default true,
  created_at timestamptz not null default now(),
  unique (facility_id, content_hash)
);
create index on iss.source_document (facility_id);

create table iss.evidence_item (
  id uuid primary key default gen_random_uuid(),
  source_document_id uuid not null references iss.source_document,
  supersedes_id uuid references iss.evidence_item,
  observation_type iss.nonempty not null,
  extracted_text iss.nonempty not null,
  location_reference iss.nonempty not null,
  extraction_status iss.extraction_status not null,
  extraction_confidence numeric(4,3) not null check (extraction_confidence between 0 and 1),
  human_review_status iss.evidence_review_status not null default 'unverified',
  embedding extensions.vector(768),
  embedding_provider text,
  embedding_model text,
  embedding_version text,
  embedding_content_hash text,
  embedded_at timestamptz,
  created_at timestamptz not null default now(),
  check ((embedding is null) = (embedding_provider is null) and (embedding is null) = (embedding_model is null)
     and (embedding is null) = (embedding_version is null) and (embedding is null) = (embedding_content_hash is null)
     and (embedding is null) = (embedded_at is null))
);
create index on iss.evidence_item (source_document_id);

-- Investigation aggregate --------------------------------------------------

create sequence iss.investigation_ref_seq;

create table iss.investigation (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique
    default 'INV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('iss.investigation_ref_seq')::text, 4, '0'),
  facility_id uuid not null,
  lga_id uuid not null,
  objective iss.nonempty not null,
  supervision_period iss.period not null,
  status iss.investigation_status not null default 'initiated',
  paused_from_status iss.investigation_status,
  status_reason text,
  created_by uuid references iss.app_user,  -- null only for seeded records
  opened_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  foreign key (facility_id, lga_id) references iss.facility (id, lga_id),
  check ((status = 'paused') = (paused_from_status is not null)),
  check (paused_from_status not in ('paused','closed','cancelled')),
  check ((status = 'closed') = (closed_at is not null))
);
create index on iss.investigation (facility_id);
create index on iss.investigation (status);

create table iss.investigation_source (
  investigation_id uuid not null references iss.investigation,
  source_document_id uuid not null references iss.source_document,
  link_reason iss.nonempty not null,
  linked_by uuid references iss.app_user,
  linked_at timestamptz not null default now(),
  primary key (investigation_id, source_document_id)
);

-- Workflow history: execution -> attempts -> tool calls ----------------------

create table iss.workflow_execution (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references iss.investigation,
  workflow_name iss.workflow_name not null,
  status iss.execution_status not null default 'queued',  -- mirrors the latest attempt (trigger)
  requested_by uuid not null references iss.app_user,
  created_at timestamptz not null default now()
);
create index on iss.workflow_execution (investigation_id);

create table iss.execution_attempt (
  id uuid primary key default gen_random_uuid(),
  execution_id uuid not null references iss.workflow_execution,
  attempt_number integer not null check (attempt_number > 0),
  status iss.execution_status not null default 'queued',
  is_complete boolean not null default false,
  input jsonb not null,
  output jsonb,
  error_code text,
  error_message text,
  retryable boolean,
  provider iss.nonempty not null,
  model iss.nonempty not null,
  prompt_version iss.nonempty not null,
  queued_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (execution_id, attempt_number),
  check ((status in ('completed','failed','cancelled')) = (finished_at is not null)),
  check (status <> 'failed' or error_code is not null)
);

create table iss.tool_execution (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references iss.execution_attempt,
  sequence integer not null check (sequence > 0),
  tool_name iss.nonempty not null,
  status iss.tool_status not null default 'running',
  input_refs jsonb not null default '{}',
  output_refs jsonb not null default '{}',
  error_message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (attempt_id, sequence)
);

-- Findings and evidence links -------------------------------------------------

create table iss.finding (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references iss.investigation,
  attempt_id uuid not null references iss.execution_attempt,
  classification iss.finding_classification not null,
  statement iss.nonempty not null,
  why_it_matters iss.nonempty not null,
  next_step iss.nonempty not null,
  is_ai_generated boolean not null default true,
  human_review_status iss.finding_review_status not null default 'pending',
  created_at timestamptz not null default now()
);
create index on iss.finding (investigation_id);

create table iss.evidence_link (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid not null references iss.finding,
  evidence_item_id uuid references iss.evidence_item,
  role iss.evidence_role not null,
  rationale iss.nonempty not null,
  expected_evidence text,
  check ((role = 'missing') = (evidence_item_id is null)),
  check (role <> 'missing' or length(btrim(expected_evidence)) > 0)
);
create index on iss.evidence_link (finding_id);
create index on iss.evidence_link (evidence_item_id);

-- Historical cases: restricted original, de-identified shared summary ----------

create table iss.historical_case (
  id uuid primary key default gen_random_uuid(),
  facility_id uuid not null references iss.facility,
  title iss.nonempty not null,
  is_synthetic boolean not null default true,
  created_at timestamptz not null default now()
);
create index on iss.historical_case (facility_id);

create table iss.historical_case_source (
  historical_case_id uuid not null references iss.historical_case,
  source_document_id uuid not null references iss.source_document,
  primary key (historical_case_id, source_document_id)
);

create table iss.historical_case_summary (
  historical_case_id uuid primary key references iss.historical_case,
  reference iss.nonempty not null unique,
  facility_type iss.nonempty not null,
  issue_category iss.nonempty not null,
  issue_summary iss.nonempty not null,
  context iss.nonempty not null,
  contributing_factors iss.nonempty not null,
  period iss.period not null,
  intervention text,
  documented_outcome text,
  sharing_status iss.sharing_status not null default 'draft',
  deidentified_by uuid references iss.app_user,
  deidentified_at timestamptz,
  is_synthetic boolean not null default true,
  embedding extensions.vector(768),
  embedding_provider text,
  embedding_model text,
  embedding_version text,
  embedding_content_hash text,
  embedded_at timestamptz,
  check (sharing_status <> 'shared' or (deidentified_by is not null and deidentified_at is not null)),
  check ((embedding is null) = (embedding_provider is null) and (embedding is null) = (embedding_model is null)
     and (embedding is null) = (embedding_version is null) and (embedding is null) = (embedding_content_hash is null)
     and (embedding is null) = (embedded_at is null))
);

create table iss.case_comparison (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references iss.investigation,
  finding_id uuid not null references iss.finding,
  attempt_id uuid not null references iss.execution_attempt,
  historical_case_id uuid not null references iss.historical_case,
  similarity_score numeric(4,3) not null check (similarity_score between 0 and 1),
  similarity iss.nonempty not null,
  differences iss.nonempty not null,
  transferability_assessment iss.nonempty not null,
  similarity_confidence iss.confidence not null,
  causation_caveat text not null check (causation_caveat =
    'Similarity does not establish a shared cause or predict that an intervention will succeed.'),
  created_at timestamptz not null default now()
);
create index on iss.case_comparison (investigation_id);

-- Actions, follow-up and verification ----------------------------------------

create table iss.corrective_action (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references iss.investigation,
  finding_id uuid not null references iss.finding,
  attempt_id uuid references iss.execution_attempt,
  supersedes_id uuid references iss.corrective_action,
  proposed_action iss.nonempty not null,
  responsible_role iss.nonempty not null,
  deadline date not null,
  success_criteria jsonb not null check (jsonb_typeof(success_criteria) = 'array' and jsonb_array_length(success_criteria) > 0),
  required_verification_evidence iss.nonempty not null,
  status iss.action_status not null default 'proposed',
  is_ai_generated boolean not null default true,
  created_at timestamptz not null default now()
);
create index on iss.corrective_action (investigation_id);
create index on iss.corrective_action (finding_id);

create table iss.follow_up_evidence (
  id uuid primary key default gen_random_uuid(),
  corrective_action_id uuid not null references iss.corrective_action,
  source_document_id uuid not null references iss.source_document,
  evidence_item_ids uuid[] not null default '{}',
  summary iss.nonempty not null,
  observed_on date not null,
  recorded_by uuid references iss.app_user,
  recorded_at timestamptz not null default now()
);
create index on iss.follow_up_evidence (corrective_action_id);

create table iss.verification_assessment (
  id uuid primary key default gen_random_uuid(),
  corrective_action_id uuid not null references iss.corrective_action,
  attempt_id uuid references iss.execution_attempt,
  outcome iss.verification_outcome not null,
  criteria_results jsonb not null check (jsonb_typeof(criteria_results) = 'array' and jsonb_array_length(criteria_results) > 0),
  unresolved_gaps jsonb not null default '[]',
  is_ai_generated boolean not null default true,
  human_review_status iss.assessment_review_status not null default 'pending',
  created_at timestamptz not null default now()
);
create index on iss.verification_assessment (corrective_action_id);

-- Decisions and audit (append-only) -----------------------------------------------

create table iss.human_decision (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references iss.investigation,
  entity_type iss.decision_entity not null,
  entity_id uuid not null,
  decision text not null,
  rationale iss.nonempty not null,
  made_by uuid not null references iss.app_user,
  decided_at timestamptz not null default now(),
  check (
    (entity_type = 'finding' and decision in ('confirm','reject','request_more_evidence','request_further_investigation'))
    or (entity_type = 'corrective_action' and decision in ('approve','modify_and_approve','reject','return_for_revision',
        'request_more_evidence','request_further_investigation'))
    or (entity_type = 'verification_assessment' and decision in ('accept','request_more_follow_up'))
    or (entity_type = 'execution_attempt' and decision = 'override_incomplete'))
);
create index on iss.human_decision (investigation_id);
create index on iss.human_decision (entity_id);

create table iss.closure_decision (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references iss.investigation,
  outcome iss.closure_outcome not null,
  rationale iss.nonempty not null,
  made_by uuid not null references iss.app_user,
  decided_at timestamptz not null default now()
);
create index on iss.closure_decision (investigation_id);

create table iss.audit_event (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid references iss.investigation,
  actor_type iss.actor_type not null,
  actor_id uuid,
  action iss.nonempty not null,
  entity_type iss.nonempty not null,
  entity_id uuid not null,
  metadata jsonb not null default '{}',
  occurred_at timestamptz not null default clock_timestamp(),
  check ((actor_type = 'user') = (actor_id is not null))
);
create index on iss.audit_event (investigation_id, occurred_at);

-- Integrity triggers ------------------------------------------------------------

create function iss.forbid_change() returns trigger language plpgsql as $$
begin
  raise exception 'append_only: % rows cannot be %d', tg_table_name, lower(tg_op) using errcode = 'P0001';
end $$;

create trigger append_only before update or delete on iss.human_decision for each row execute function iss.forbid_change();
create trigger append_only before update or delete on iss.closure_decision for each row execute function iss.forbid_change();
create trigger append_only before update or delete on iss.audit_event for each row execute function iss.forbid_change();
create trigger never_deleted before delete on iss.investigation for each row execute function iss.forbid_change();

-- The one definition of allowed investigation status changes (docs/data-model.md section 4).
create function iss.check_investigation_transition() returns trigger language plpgsql as $$
begin
  if new.status = old.status then
    return new;
  elsif old.status in ('closed','cancelled') then
    raise exception 'invalid_transition: % is terminal', old.status using errcode = 'P0001';
  elsif new.status = 'cancelled' then
    return new;
  elsif new.status = 'paused' then
    if new.paused_from_status is distinct from old.status then
      raise exception 'invalid_transition: pause must store the current status' using errcode = 'P0001';
    end if;
    return new;
  elsif old.status = 'paused' then
    if new.status <> old.paused_from_status then
      raise exception 'invalid_transition: resume must return to %', old.paused_from_status using errcode = 'P0001';
    end if;
    return new;
  elsif new.status = 'closed' and not exists (select 1 from iss.closure_decision c where c.investigation_id = new.id) then
    raise exception 'gate_not_satisfied: closing requires a closure decision' using errcode = 'P0001';
  elsif (old.status::text, new.status::text) not in (values
      ('initiated','evidence_collection'), ('evidence_collection','analysis'), ('analysis','finding_review'),
      ('finding_review','historical_review'), ('finding_review','closure_review'), ('finding_review','evidence_collection'),
      ('finding_review','analysis'), ('historical_review','action_proposal'), ('action_proposal','action_approval'),
      ('action_approval','action_in_progress'), ('action_approval','closure_review'), ('action_approval','action_proposal'),
      ('action_approval','evidence_collection'), ('action_approval','analysis'), ('action_in_progress','verification'),
      ('verification','closure_review'), ('closure_review','action_in_progress'), ('closure_review','closed')) then
    raise exception 'invalid_transition: % -> %', old.status, new.status using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger check_transition before update of status on iss.investigation
  for each row execute function iss.check_investigation_transition();

-- A finished attempt is history: it is never changed. Retries are new attempts.
create function iss.check_attempt_update() returns trigger language plpgsql as $$
begin
  if old.status in ('completed','failed','cancelled') then
    raise exception 'append_only: finished attempt % cannot change', old.id using errcode = 'P0001';
  end if;
  if new.execution_id <> old.execution_id or new.attempt_number <> old.attempt_number or new.input <> old.input then
    raise exception 'append_only: attempt identity and input cannot change' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger check_attempt_update before update on iss.execution_attempt
  for each row execute function iss.check_attempt_update();

create function iss.mirror_execution_status() returns trigger language plpgsql as $$
begin
  update iss.workflow_execution set status = new.status where id = new.execution_id;
  return new;
end $$;
create trigger mirror_status after insert or update of status on iss.execution_attempt
  for each row execute function iss.mirror_execution_status();

-- A confirmed finding needs a supporting link; checked at commit so the links can be written after the finding.
create function iss.check_confirmed_finding() returns trigger language plpgsql as $$
begin
  if new.classification = 'confirmed_finding' and not exists (
      select 1 from iss.evidence_link l where l.finding_id = new.id and l.role = 'supports') then
    raise exception 'gate_not_satisfied: a confirmed finding needs a supporting evidence link' using errcode = 'P0001';
  end if;
  return null;
end $$;
create constraint trigger confirmed_needs_support after insert or update of classification on iss.finding
  deferrable initially deferred for each row execute function iss.check_confirmed_finding();
