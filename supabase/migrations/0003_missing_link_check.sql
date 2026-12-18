-- 0001's check let a `missing` link through with a null expected_evidence (length(null) is null, which passes).
alter table iss.evidence_link drop constraint evidence_link_check1;
alter table iss.evidence_link add constraint evidence_link_missing_names_expected
  check (role <> 'missing' or coalesce(length(btrim(expected_evidence)), 0) > 0);
