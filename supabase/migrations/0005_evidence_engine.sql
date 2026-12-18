-- Phases 3-4: structured observations on evidence, embedding writes, and private document storage scoped by facility.

alter table iss.evidence_item
  add column structured jsonb not null default '{}',
  add column extraction_method text not null default 'unknown';

grant update (embedding, embedding_provider, embedding_model, embedding_version, embedding_content_hash, embedded_at)
  on iss.evidence_item to authenticated;

-- Objects live at <facility_id>/<document_id>/<file name> in a private bucket. Storage applies these policies with
-- the caller's own token, so the backend never needs the secret key for ordinary uploads and downloads.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('source-documents', 'source-documents', false, 10485760, array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;

create function iss.storage_path_facility(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then split_part(p_name, '/', 1)::uuid end
$$;
grant execute on function iss.storage_path_facility(text) to authenticated;

create policy "iss source documents: read in facility scope" on storage.objects for select to authenticated
  using (bucket_id = 'source-documents' and iss.can_access_facility(iss.storage_path_facility(name)));
create policy "iss source documents: supervisors upload in facility scope" on storage.objects for insert to authenticated
  with check (bucket_id = 'source-documents' and iss.current_user_role() = 'supervisor'
              and iss.can_access_facility(iss.storage_path_facility(name)));
-- No update or delete policy: stored source documents are never replaced or removed by users.
