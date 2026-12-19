-- What a proposal rests on: why it is recommended, the finding's evidence links and the historical comparisons used.
alter table iss.corrective_action
  add column rationale text,
  add column evidence_link_ids uuid[] not null default '{}',
  add column comparison_ids uuid[] not null default '{}';

create function iss.audit_action() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.status = old.status then return null; end if;
  perform iss.write_audit(new.investigation_id,
    'corrective_action' || case when tg_op = 'INSERT' then '.created' else '.status_changed' end,
    'corrective_action', new.id,
    jsonb_build_object('finding_id', new.finding_id, 'status', new.status, 'is_ai_generated', new.is_ai_generated));
  return null;
end $$;
create trigger audit after insert or update of status on iss.corrective_action for each row execute function iss.audit_action();
