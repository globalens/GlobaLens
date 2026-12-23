-- migrate:up

-- A file whose lake files cannot be read is set aside: publishing goes on without it, and a
-- worker rebuilds it (docs/adr/0040-damaged-files-are-set-aside.md). Its state does not change.
-- Every column is new and has a default, so the release before this one runs on it unchanged.
alter table ingest.interval
  add column aside_at     timestamptz,                -- since when it is left out; null: it is not
  add column aside_reason text,                       -- what is wrong with it. Never a title or URL
  add column repair_tries int not null default 0,     -- repairs started since it was set aside
  add column repaired_at  timestamptz,                -- when a repair last put it back
  add constraint interval_aside_check
    check (aside_at is null or state in ('loaded', 'published'));

create index interval_aside_idx on ingest.interval (next_attempt_at) where aside_at is not null;

comment on column ingest.interval.aside_at is
  'Set by the publisher when the lake files are missing or damaged, cleared by the repair. While it is set the publisher leaves the file out.';

-- migrate:down

drop index ingest.interval_aside_idx;
alter table ingest.interval
  drop constraint interval_aside_check,
  drop column repaired_at,
  drop column repair_tries,
  drop column aside_reason,
  drop column aside_at;
