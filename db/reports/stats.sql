-- One MVCC snapshot. The application binds all three UTC window parameters.
with bounds as (
  select %(start)s::timestamptz as first, %(end)s::timestamptz as last,
         %(as_of)s::timestamptz as as_of
), slots as (
  select s.stream, g.stamp, i.listed_at, p.seq is not null as attributed_on_time,
         case when i.state = 'published' and i.published_at <= b.as_of then i.published_at end as live,
         exists (
           select 1 from ingest.known_gap k
           where k.stream = s.stream and g.stamp between k.first_stamp and k.last_stamp
             and k.recorded_at <= b.as_of
         ) as gap
  from bounds b
  cross join generate_series(b.first, b.last - interval '15 minutes', interval '15 minutes') g(stamp)
  cross join unnest(enum_range(null::ingest.stream)) s(stream)
  left join ingest.interval i on (i.stream, i.stamp) = (s.stream, g.stamp)
  -- The publisher marks the interval and finishes its pass in one transaction, after
  -- exposing now.json. A known gap only changes the older gap-adjusted measures below.
  left join ingest.publish_pass p
    on i.state = 'published' and i.seq = p.seq and p.seq > 0 and i.published_at = p.finished_at
   and p.manifest_key ~ '^cdn/live/dt=[0-9]{4}-[0-9]{2}-[0-9]{2}/manifest/[0-9a-f]{32}[.]json$'
   and p.started_at <= p.finished_at and i.listed_at <= p.finished_at
   and p.finished_at <= g.stamp + interval '30 minutes' and p.finished_at <= b.as_of
), samples as (
  select *, case when not gap and live >= listed_at
    then ceil(extract(epoch from live - listed_at))::bigint end as lag_s
  from slots
), streams as (
  select stream, jsonb_build_object(
    'known_gaps', count(*) filter (where gap),
    'expected', count(*) filter (where not gap),
    'published', count(live) filter (where not gap),
    'ledger_30m', count(*) filter (where attributed_on_time),
    'grid_30m', count(*) filter (where not gap and live <= stamp + interval '30 minutes'),
    'complete_24h', count(*) filter (where not gap and live <= stamp + interval '24 hours'),
    'observed_lag_n', count(lag_s),
    'observed_p50_s', percentile_disc(0.5) within group (order by lag_s),
    'observed_p95_s', percentile_disc(0.95) within group (order by lag_s)
  ) as figures
  from samples group by stream
), passes as (
  select p.seq, p.objects -> 'puts' as puts
  from ingest.publish_pass p, bounds b
  where p.finished_at >= b.first and p.finished_at < b.last
), measures as (
  select p.seq, (jsonb_typeof(p.puts) = 'object' and f.valid = f.entries) as measured, f.n, f.bytes
  from passes p
  cross join lateral (
    select count(*) as entries, count(*) filter (where n is not null and bytes is not null) as valid,
           coalesce(sum(n), 0) as n, coalesce(sum(bytes), 0) as bytes
    from (
      select case when jsonb_typeof(v->'n') = 'number' and v->>'n' ~ '^[0-9]+$'
                then (v->>'n')::numeric end as n,
             case when jsonb_typeof(v->'bytes') = 'number' and v->>'bytes' ~ '^[0-9]+$'
                then (v->>'bytes')::numeric end as bytes
      from jsonb_each(case when jsonb_typeof(p.puts) = 'object' then p.puts else '{}'::jsonb end) e(k,v)
    ) classes
  ) f
)
select jsonb_build_object(
  'streams', (select jsonb_object_agg(stream::text, figures) from streams),
  'publisher', jsonb_build_object(
    'completed_passes', count(*), 'measured_passes', count(*) filter (where measured),
    'puts', sum(n) filter (where measured), 'bytes', sum(bytes) filter (where measured)
  ),
  -- Damaged files (docs/adr/0040-damaged-files-are-set-aside.md): the state at the time of the
  -- report, not of its window, which ended a day earlier.
  'set_aside', (
    select jsonb_build_object(
      'now', count(*) filter (where i.aside_at <= b.as_of),
      'repaired_7d', count(*) filter (
        where i.repaired_at > b.as_of - interval '7 days' and i.repaired_at <= b.as_of)
    ) from bounds b left join ingest.interval i
      on i.aside_at is not null or i.repaired_at is not null
  )
) from measures;
