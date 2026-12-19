-- Implementation updates, author names, and audit for the records added after approval.
create table iss.action_update (
  id uuid primary key default gen_random_uuid(),
  corrective_action_id uuid not null references iss.corrective_action,
  progress smallint not null check (progress between 0 and 100),
  note iss.nonempty not null,
  recorded_by uuid not null references iss.app_user,
  recorded_at timestamptz not null default clock_timestamp()
);
create index on iss.action_update (corrective_action_id);
alter table iss.action_update enable row level security;
grant select, insert on iss.action_update to authenticated;
create policy read on iss.action_update for select to authenticated
  using (iss.can_access_investigation(iss.parent_investigation('action', corrective_action_id)));
create policy write on iss.action_update for insert to authenticated
  with check (iss.can_write_investigation(iss.parent_investigation('action', corrective_action_id)));
create trigger append_only before update or delete on iss.action_update for each row execute function iss.forbid_change();

-- A person's name is shown only next to a record of an investigation the caller can already read.
create function iss.record_author(p_investigation uuid, p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.display_name::text from iss.app_user u where u.id = p_user and iss.can_access_investigation(p_investigation)
$$;
revoke all on function iss.record_author(uuid, uuid) from public;
grant execute on function iss.record_author(uuid, uuid) to authenticated;

create function iss.audit_action_child() returns trigger language plpgsql security definer set search_path = '' as $$
declare inv uuid;
begin
  select investigation_id into inv from iss.corrective_action where id = new.corrective_action_id;
  perform iss.write_audit(inv, tg_table_name || case when tg_op = 'INSERT' then '.created' else '.status_changed' end,
                          tg_table_name::text, new.id, jsonb_build_object('corrective_action_id', new.corrective_action_id));
  return null;
end $$;
create trigger audit after insert on iss.action_update for each row execute function iss.audit_action_child();
create trigger audit after insert on iss.follow_up_evidence for each row execute function iss.audit_action_child();
create trigger audit after insert or update of human_review_status on iss.verification_assessment
  for each row execute function iss.audit_action_child();
