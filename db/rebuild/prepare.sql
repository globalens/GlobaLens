lock table ingest.interval, ingest.publish_pass, ingest.known_gap, prov.source in access exclusive mode;

do $$
begin
  if exists (select from ingest.interval) or exists (select from ingest.publish_pass) then
    raise exception 'restore requires an empty ingest ledger on a freshly migrated database';
  end if;
end $$;

-- The fresh release's migrations own the canonical provenance. The archive may also contain
-- known gaps learned after migration. Their original recorded_at timestamps are restored.
create temporary table expected_source on commit drop as table prov.source;
create temporary table expected_gap on commit drop as
  select stream, first_stamp, last_stamp, intervals, reason from ingest.known_gap;
create temporary table retained_pointer on commit drop as select :'pointer'::jsonb as doc;
truncate table prov.source, ingest.known_gap;
