-- Every nominal stamp counts for freshness, including missing files and recorded gaps.
-- The normal publisher assigns the interval and finishes its pass in one transaction
-- after exposing now.json. Both rows receive the same database transaction timestamp.
with grid as (
  select s.stream, g.stamp
  from unnest(enum_range(null::ingest.stream)) s(stream)
  cross join generate_series(%(start)s::timestamptz, %(end)s::timestamptz - interval '15 minutes',
                             interval '15 minutes') g(stamp)
), totals as (
  select grid.stream, count(*) as scheduled, count(p.seq) as on_time
  from grid
  left join ingest.interval i using (stream, stamp)
  left join ingest.publish_pass p
    on i.state = 'published' and i.seq = p.seq and p.seq > 0 and i.published_at = p.finished_at
   and p.manifest_key ~ '^cdn/live/dt=[0-9]{4}-[0-9]{2}-[0-9]{2}/manifest/[0-9a-f]{32}[.]json$'
   and p.started_at <= p.finished_at and i.listed_at <= p.finished_at
   and p.finished_at <= grid.stamp + interval '30 minutes' and p.finished_at <= %(as_of)s
  group by grid.stream
)
select jsonb_object_agg(stream, jsonb_build_object(
  'on_time', on_time, 'scheduled', scheduled, 'meets_99_percent', 100 * on_time >= 99 * scheduled
)) from totals;
