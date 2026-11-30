do $$
declare
  pointer jsonb := (select doc from retained_pointer);
  last_pass ingest.publish_pass%rowtype;
begin
  if exists (table expected_source except table prov.source)
     or exists (table prov.source except table expected_source) then
    raise exception 'restored provenance differs from the release seed';
  end if;
  if exists (table expected_gap except
      select stream, first_stamp, last_stamp, intervals, reason from ingest.known_gap) then
    raise exception 'restored gaps disagree with the target seed';
  end if;
  if exists (select from ingest.interval i left join ingest.publish_pass p on p.seq = i.seq
             where i.state = 'published' and p.finished_at is null) then
    raise exception 'published interval has no finished pass';
  end if;
  select * into last_pass from ingest.publish_pass where finished_at is not null order by seq desc limit 1;
  if not found then
    if pointer <> 'null'::jsonb then raise exception 'retained pointer has no finished pass'; end if;
  elsif pointer->'v' is distinct from '1'::jsonb or
        pointer->'seq' is distinct from to_jsonb(last_pass.seq) or
        last_pass.seq < 1 or
        jsonb_typeof(pointer->'manifest') is distinct from 'string' or
        (pointer->>'manifest') !~ '^live/dt=[0-9]{4}-[0-9]{2}-[0-9]{2}/manifest/[0-9a-f]{32}\.json$' or
        'cdn/' || (pointer->>'manifest') is distinct from last_pass.manifest_key then
    raise exception 'retained pointer does not match the latest finished pass';
  end if;
end $$;
