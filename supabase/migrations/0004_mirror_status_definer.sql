-- The mirror trigger only copies the latest attempt's status onto its execution. Users have no UPDATE on
-- workflow_execution (so they cannot set its status directly); the trigger runs as its owner to do this one write.
alter function iss.mirror_execution_status() security definer set search_path = '';
