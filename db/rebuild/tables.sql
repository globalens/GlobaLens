select string_agg(n.nspname || '.' || c.relname, ' ' order by n.nspname, c.relname)
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('ingest', 'prov') and c.relkind in ('r', 'p', 'f', 'm', 'S');
