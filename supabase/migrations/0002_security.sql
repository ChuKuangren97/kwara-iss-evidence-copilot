-- Access control: the backend's restricted role, grants, row-level security and automatic audit events.
-- Model: role says what a user may do, iss.user_scope says where (docs/data-model.md, "User and UserScope").

-- The backend logs in as iss_app (password set outside migrations by backend/scripts/create_app_role.py).
-- It owns nothing and cannot bypass RLS; each request switches to `authenticated` with the caller's JWT claims.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'iss_app') then
    create role iss_app nologin noinherit nobypassrls;
  end if;
end $$;
grant authenticated to iss_app;

revoke all on schema iss from public;
grant usage on schema iss to authenticated;
revoke all on all tables in schema iss from public, anon, authenticated;
revoke all on all functions in schema iss from public;

-- Reads are filtered by RLS below; writes are limited to what the lifecycle needs.
grant select on all tables in schema iss to authenticated;
grant insert on iss.investigation, iss.investigation_source, iss.source_document, iss.evidence_item, iss.finding,
  iss.evidence_link, iss.case_comparison, iss.workflow_execution, iss.execution_attempt, iss.tool_execution,
  iss.corrective_action, iss.follow_up_evidence, iss.verification_assessment, iss.human_decision, iss.closure_decision
  to authenticated;
grant update (objective, status, paused_from_status, status_reason, updated_at, closed_at) on iss.investigation to authenticated;
grant update (processing_status, review_status, content_hash) on iss.source_document to authenticated;
grant update (human_review_status) on iss.evidence_item to authenticated;
grant update (classification, human_review_status) on iss.finding to authenticated;
grant update (status, is_complete, output, error_code, error_message, retryable, started_at, finished_at)
  on iss.execution_attempt to authenticated;
grant update (status, output_refs, error_message, finished_at) on iss.tool_execution to authenticated;
grant update (status) on iss.corrective_action to authenticated;
grant update (human_review_status) on iss.verification_assessment to authenticated;
grant usage on sequence iss.investigation_ref_seq to authenticated;
-- No UPDATE or DELETE on human_decision, closure_decision or audit_event; no INSERT on audit_event (triggers write it).

-- Scope helpers. SECURITY DEFINER so they can read scope tables without recursive RLS; search_path pinned.
create function iss.current_user_role() returns iss.user_role
language sql stable security definer set search_path = '' as $$
  select role from iss.app_user where id = auth.uid()
$$;

create function iss.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'administrator' from iss.app_user where id = auth.uid()), false)
$$;

create function iss.can_access_facility(p_facility uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from iss.app_user u where u.id = auth.uid() and u.role = 'administrator')
      or exists (select 1 from iss.user_scope s join iss.facility f on f.id = p_facility
                 where s.user_id = auth.uid() and (s.facility_id = f.id or s.lga_id = f.lga_id))
$$;

create function iss.can_access_lga(p_lga uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select iss.is_admin()
      or exists (select 1 from iss.user_scope s left join iss.facility f on f.id = s.facility_id
                 where s.user_id = auth.uid() and p_lga in (s.lga_id, f.lga_id))
$$;

create function iss.has_any_scope() returns boolean
language sql stable security definer set search_path = '' as $$
  select iss.is_admin() or exists (select 1 from iss.user_scope s where s.user_id = auth.uid())
$$;

create function iss.can_access_investigation(p_investigation uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select iss.can_access_facility(i.facility_id) from iss.investigation i where i.id = p_investigation), false)
$$;

-- Writers: supervisors and reviewers in scope. Which decision each role may take is checked by the backend.
create function iss.can_write_investigation(p_investigation uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select iss.current_user_role() in ('supervisor','reviewer') and iss.can_access_investigation(p_investigation)
$$;

create function iss.case_facility(p_case uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select facility_id from iss.historical_case where id = p_case
$$;

create function iss.parent_investigation(p_table text, p_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare r uuid;
begin
  case p_table
    when 'execution' then select investigation_id into r from iss.workflow_execution where id = p_id;
    when 'attempt' then select e.investigation_id into r from iss.execution_attempt a
                        join iss.workflow_execution e on e.id = a.execution_id where a.id = p_id;
    when 'finding' then select investigation_id into r from iss.finding where id = p_id;
    when 'action' then select investigation_id into r from iss.corrective_action where id = p_id;
  end case;
  return r;
end $$;

create function iss.document_facility(p_document uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select facility_id from iss.source_document where id = p_document
$$;

grant execute on function iss.current_user_role(), iss.is_admin(), iss.can_access_facility(uuid), iss.can_access_lga(uuid),
  iss.has_any_scope(), iss.can_access_investigation(uuid), iss.can_write_investigation(uuid), iss.case_facility(uuid),
  iss.parent_investigation(text, uuid), iss.document_facility(uuid) to authenticated;

-- Row-level security on every table --------------------------------------------------

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'iss' loop
    execute format('alter table iss.%I enable row level security', t);
  end loop;
end $$;

create policy read on iss.lga for select to authenticated using (iss.can_access_lga(id));
create policy read on iss.facility for select to authenticated using (iss.can_access_facility(id));
create policy read on iss.app_user for select to authenticated using (id = auth.uid() or iss.is_admin());
create policy read on iss.user_scope for select to authenticated using (user_id = auth.uid() or iss.is_admin());

create policy read on iss.source_document for select to authenticated using (iss.can_access_facility(facility_id));
create policy write on iss.source_document for insert to authenticated
  with check (iss.current_user_role() = 'supervisor' and iss.can_access_facility(facility_id));
create policy change on iss.source_document for update to authenticated
  using (iss.current_user_role() = 'supervisor' and iss.can_access_facility(facility_id));

create policy read on iss.evidence_item for select to authenticated
  using (iss.can_access_facility(iss.document_facility(source_document_id)));
create policy write on iss.evidence_item for insert to authenticated
  with check (iss.current_user_role() = 'supervisor' and iss.can_access_facility(iss.document_facility(source_document_id)));
create policy change on iss.evidence_item for update to authenticated
  using (iss.current_user_role() = 'supervisor' and iss.can_access_facility(iss.document_facility(source_document_id)));

create policy read on iss.investigation for select to authenticated using (iss.can_access_facility(facility_id));
create policy write on iss.investigation for insert to authenticated
  with check (iss.current_user_role() = 'supervisor' and iss.can_access_facility(facility_id) and created_by = auth.uid());
create policy change on iss.investigation for update to authenticated
  using (iss.can_write_investigation(id)) with check (iss.can_access_facility(facility_id));

-- Tables that carry investigation_id directly.
do $$ declare t text; begin
  foreach t in array array['investigation_source','workflow_execution','finding','case_comparison','corrective_action',
                           'human_decision','closure_decision'] loop
    execute format('create policy read on iss.%I for select to authenticated using (iss.can_access_investigation(investigation_id))', t);
    execute format('create policy write on iss.%I for insert to authenticated with check (iss.can_write_investigation(investigation_id))', t);
    execute format('create policy change on iss.%I for update to authenticated using (iss.can_write_investigation(investigation_id))', t);
  end loop;
end $$;

-- Tables that reach an investigation through a parent row.
do $$ declare t text; parent text; col text; begin
  for t, parent, col in values ('execution_attempt','execution','execution_id'), ('tool_execution','attempt','attempt_id'),
      ('evidence_link','finding','finding_id'), ('follow_up_evidence','action','corrective_action_id'),
      ('verification_assessment','action','corrective_action_id') loop
    execute format('create policy read on iss.%I for select to authenticated using (iss.can_access_investigation(iss.parent_investigation(%L, %I)))', t, parent, col);
    execute format('create policy write on iss.%I for insert to authenticated with check (iss.can_write_investigation(iss.parent_investigation(%L, %I)))', t, parent, col);
    execute format('create policy change on iss.%I for update to authenticated using (iss.can_write_investigation(iss.parent_investigation(%L, %I)))', t, parent, col);
  end loop;
end $$;

-- Historical cases: the identifiable original stays in scope; only shared, de-identified summaries cross it.
create policy read on iss.historical_case for select to authenticated using (iss.can_access_facility(facility_id));
create policy read on iss.historical_case_source for select to authenticated
  using (iss.can_access_facility(iss.case_facility(historical_case_id)));
create policy read on iss.historical_case_summary for select to authenticated
  using ((sharing_status = 'shared' and iss.has_any_scope()) or iss.can_access_facility(iss.case_facility(historical_case_id)));

create policy read on iss.audit_event for select to authenticated
  using (case when investigation_id is null then iss.is_admin() else iss.can_access_investigation(investigation_id) end);
-- schema_migrations (created by the runner) has RLS and no policy: invisible to authenticated.

-- Audit -----------------------------------------------------------------------------

create function iss.write_audit(p_investigation uuid, p_action text, p_entity_type text, p_entity_id uuid, p_metadata jsonb)
returns uuid language sql security definer set search_path = '' as $$
  insert into iss.audit_event (investigation_id, actor_type, actor_id, action, entity_type, entity_id, metadata)
  values (p_investigation, case when auth.uid() is null then 'system' else 'user' end::iss.actor_type, auth.uid(),
          p_action, p_entity_type, p_entity_id, coalesce(p_metadata, '{}'))
  returning id
$$;

-- Explicit audit for events with no row change, such as reading a restricted original. Caller must be in scope.
create function iss.record_audit(p_investigation uuid, p_action text, p_entity_type text, p_entity_id uuid, p_metadata jsonb default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or (p_investigation is not null and not iss.can_access_investigation(p_investigation)) then
    raise exception 'record_audit: caller not permitted' using errcode = '42501';
  end if;
  return iss.write_audit(p_investigation, p_action, p_entity_type, p_entity_id, p_metadata);
end $$;
grant execute on function iss.record_audit(uuid, text, text, uuid, jsonb) to authenticated;

-- Row changes are audited by triggers, so no code path can skip them.
create function iss.audit_row() returns trigger language plpgsql security definer set search_path = '' as $$
declare inv uuid; ent uuid; meta jsonb := '{}';
begin
  case tg_table_name
    when 'investigation' then
      inv := new.id; ent := new.id;
      if tg_op = 'UPDATE' then
        if new.status = old.status then return null; end if;
        meta := jsonb_build_object('from', old.status, 'to', new.status, 'reason', new.status_reason);
      end if;
    when 'investigation_source' then inv := new.investigation_id; ent := new.source_document_id;
    when 'workflow_execution' then inv := new.investigation_id; ent := new.id; meta := jsonb_build_object('workflow', new.workflow_name);
    when 'execution_attempt' then
      inv := iss.parent_investigation('execution', new.execution_id); ent := new.id;
      if tg_op = 'UPDATE' and new.status = old.status then return null; end if;
      meta := jsonb_build_object('attempt_number', new.attempt_number, 'status', new.status, 'error_code', new.error_code);
    when 'human_decision' then inv := new.investigation_id; ent := new.id;
      meta := jsonb_build_object('entity_type', new.entity_type, 'entity_id', new.entity_id, 'decision', new.decision);
    when 'closure_decision' then inv := new.investigation_id; ent := new.id; meta := jsonb_build_object('outcome', new.outcome);
  end case;
  perform iss.write_audit(inv, tg_table_name || case when tg_op = 'INSERT' then '.created' else '.status_changed' end,
                          tg_table_name, ent, meta);
  return null;
end $$;

create trigger audit after insert or update of status on iss.investigation for each row execute function iss.audit_row();
create trigger audit after insert on iss.investigation_source for each row execute function iss.audit_row();
create trigger audit after insert on iss.workflow_execution for each row execute function iss.audit_row();
create trigger audit after insert or update of status on iss.execution_attempt for each row execute function iss.audit_row();
create trigger audit after insert on iss.human_decision for each row execute function iss.audit_row();
create trigger audit after insert on iss.closure_decision for each row execute function iss.audit_row();
