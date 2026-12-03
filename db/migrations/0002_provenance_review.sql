-- migrate:up
-- Confirm the review only for the corresponding rights and attribution.
with reviewed (source_id, licence, redistribute_ok, share_alike, nc, attribution_text, verified_on) as (
-- seed:begin prov.source (from prov/sources.yml)
values
  ('gdelt-gkg-2.1', 'GDELT Terms of Use', true, false, false, 'Source: The GDELT Project (https://www.gdeltproject.org/)', date '2026-11-30'),
  ('natural-earth', 'Public domain', true, false, false, 'Made with Natural Earth', date '2026-11-30'),
  ('protomaps-basemap', 'ODbL-1.0', true, true, false, 'Protomaps © OpenStreetMap contributors', date '2026-11-30'),
  ('openfreemap', 'ODbL-1.0', false, true, false, 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap', date '2026-11-30')
-- seed:end prov.source
)
update prov.source as s
set verified_on = r.verified_on
from reviewed as r
where s.source_id = r.source_id and s.verified_on = date '2026-10-28'
  and (s.licence, s.redistribute_ok, s.share_alike, s.nc, s.attribution_text)
    = (r.licence, r.redistribute_ok, r.share_alike, r.nc, r.attribution_text);

-- migrate:down
-- Revert the same reviewed rights and date to the canonical 0001 date.
with reviewed (source_id, licence, redistribute_ok, share_alike, nc, attribution_text, verified_on) as (
-- seed:begin prov.source (from prov/sources.yml)
values
  ('gdelt-gkg-2.1', 'GDELT Terms of Use', true, false, false, 'Source: The GDELT Project (https://www.gdeltproject.org/)', date '2026-11-30'),
  ('natural-earth', 'Public domain', true, false, false, 'Made with Natural Earth', date '2026-11-30'),
  ('protomaps-basemap', 'ODbL-1.0', true, true, false, 'Protomaps © OpenStreetMap contributors', date '2026-11-30'),
  ('openfreemap', 'ODbL-1.0', false, true, false, 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap', date '2026-11-30')
-- seed:end prov.source
)
update prov.source as s
set verified_on = date '2026-10-28'
from reviewed as r
where s.source_id = r.source_id and s.verified_on = r.verified_on
  and (s.licence, s.redistribute_ok, s.share_alike, s.nc, s.attribution_text)
    = (r.licence, r.redistribute_ok, r.share_alike, r.nc, r.attribution_text);
