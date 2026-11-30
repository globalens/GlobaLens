-- A reserved sequence alone cannot authorize a public report. Recheck a queued report's
-- own source as well as the latest origin pointer in one readonly snapshot.
select exists (
  select 1 from ingest.publish_pass
  where seq = %(current_seq)s and manifest_key = %(current_manifest)s and finished_at is not null
), exists (
  select 1 from ingest.publish_pass
  where seq = %(source_seq)s and manifest_key = %(source_manifest)s and finished_at is not null
), (select max(seq) from ingest.publish_pass where finished_at is not null);
