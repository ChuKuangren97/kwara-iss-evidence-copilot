-- Decision history names its reviewer. app_user is readable only by its own user (and admins), so this returns the
-- display name of a decision's maker to anyone who can already read that decision, and nothing else.
create function iss.decision_maker_name(p_decision uuid) returns text
language sql stable security definer set search_path = '' as $$
  select u.display_name::text from iss.human_decision d join iss.app_user u on u.id = d.made_by
  where d.id = p_decision and iss.can_access_investigation(d.investigation_id)
$$;
revoke all on function iss.decision_maker_name(uuid) from public;
grant execute on function iss.decision_maker_name(uuid) to authenticated;
