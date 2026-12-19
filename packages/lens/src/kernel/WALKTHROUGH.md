# Which points are in the Lens?

The page gives the Lens a position buffer from the point shard and the camera's current cap. A cap is the patch on a sphere within a given angle of its centre. The code runs once at decode, once per camera change and once per candidate point, respectively.

## From three columns to one buffer

The publisher quantizes each unit vector by multiplying its components by 32767 and rounding. Its axes point toward the equator at Greenwich, the equator at 90° east and the North Pole. `decodeUnitVectors` preserves this frame and the shard's row order. Country and administrative coverage occupy a different Arrow table.

Each integer component may differ from its unrounded value by half a unit. The length of the three-dimensional rounding error is therefore at most √3/2. The function rejects a triple whose length falls outside that bound around 32767, including a zero vector. It also rejects columns of different lengths before processing any row.

Dividing each integer component by the length of its triple produces a unit vector. This folds the wire scaling and normalization into one division, because scaling all three components by the same positive number preserves their direction. Writing the result into an interleaved `Float32Array` rounds once and gives both the query and renderer the same coordinates. Row `i` begins at `3 * i`.

## From the reticle to a cap

`createLensCap` takes the longitude and latitude unprojected at the reticle centre in degrees, and the angular separation between centre and rim in radians. The camera supplies the angle, so the kernel works through the globe-to-Mercator transition without estimating a radius from zoom. For the P1 aperture, a distance in kilometres divided by 6371 gives the angle used in the tests.

The function converts the centre to a unit vector in the publisher's frame and rounds the components to float32, ready for a shader uniform. It computes the squared length of the straight chord from centre to rim as `4 * sin(angle / 2)²` and rounds that threshold once. This is algebraically equal to `2 - 2 * cos(angle)` and preserves precision for small angles.

## Testing a row

`containsRow` subtracts the centre from a decoded point, squares the three differences and sums them. The point belongs to the cap if this squared distance is at most the rim threshold. Squaring differences of nearby values retains precision in the smallest aperture. The intended shader uses the same position buffer, centre and threshold with `dot(point - center, point - center) <= chordSquared`.

## Checking the boundary

`cap.test.ts` constructs positions on both sides of the rim from initial positions, bearings and angular distances. Its independent oracle measures the great-circle angle using the haversine formula on latitude and longitude. It compares all results against the source position within one wire quantization step, then repeats the comparison against the decoded position at float32 precision. Separate cases check the reticle centre at the minimum aperture, the date line, the poles, an inclusive rim and malformed inputs.

The production renderer still needs an integration check that its unprojected centre, buffer and uniform reach the actual highlight shader. The phase's physical-device check belongs to that integration.

## Tool choice

Turf's distance API works in geographical coordinates and computes haversine distance. This package already receives Cartesian columns and also needs a GPU attribute buffer. Native typed arrays and a squared chord supply both representations without converting each candidate back to longitude and latitude. Haversine remains the independent reference in tests. [Turf distance](https://turfjs.org/docs/api/distance)

## From selected city rows to title objects

The city query supplies validated, immutable point columns. For each row of the chosen language,
`selectPointRows` computes the same squared chord as `containsRow` once. A row on any threshold
is inside that band. The local boundary is the smaller of one ninth of the full squared chord
and the chord for 75 km. The nearby boundary uses half the squared chord and the chord for
450 km. These fractions match the reader's existing ranking rule. The enclosing cap covers
the remaining band.

A byte at each original row records its band. Zero means outside the chosen cap or language.
For each of the 122 H3 base cells, the kernel retains the closest band and newest matching interval.
It sorts occupied cells by ascending band, descending interval and ascending cell number. The
first eligible title request therefore uses the same cell as the scalar query, including ties in
compacted hours. Existing title reads still enforce their own byte allowance.

A title carries an unsigned interval and article key. `findSelectedRow` binary-searches their
lexicographic order, then walks backwards across equal identities until it finds a selected row.
This reproduces the previous last-matching-row rule. Already sorted wire rows use their original
positions. Unordered shards get a stable ordinal array on the first title lookup. The weak cache
follows the immutable identity columns and can be collected with them. Geographic distances
can use the returned original row.

The page computes a newly seen point window locally. Large windows also initialize a dedicated
worker holding copies of the input columns. Later caps on the same window send only the cap and
language. The worker transfers each result's band and cell buffers back to the page. The buffers
used by the renderer and the title join stay owned by the page. A unique request ID routes each
reply. The window version rejects stale registrations, an aborted request discards its reply,
and a failed or unresponsive worker falls back to the same kernel on the page.

`selection.test.ts` compares row membership, all three bands, exact identities and cell order with
an independent scalar implementation across seeded windows. It exercises the poles, date line,
duplicate keys, unordered rows, full and empty caps, the unsigned integer limit and boundary ties.
The browser benchmark uses the same exported worker, times the setup clone separately, and
includes the result transfer in each warm query. Reproduce it with the instructions in
[the benchmark guide](../../../../bench/README.md#lens-selection-and-worker-transfer).

## What the turning ring counts

A point window contains one row per report whose primary mention GDELT located at city
or landmark level. It can include articles without a title. `prepareReadout` registers
each loaded shard's normalized positions, source language bytes and outlet hashes.
The publisher cuts the window into disjoint intervals. Each report therefore contributes
once. Country, administrative and unlocated reports have separate aggregates. A country's
intersection with the rim cannot place those reports at a point inside it.

At registration, each distinct domain hash in the window gets one dense slot shared across
all shards. A worker can build the index from just the outlet columns and transfer its new
slot buffers to the page. `prepareIndexedReadout` checks shard counts and row alignment
before joining the index to the page’s existing language and position buffers. It does
not check the slot values themselves, so the caller must pass the index that
`indexReadoutOutlets` built from these same columns. A caller should give each window
its own worker and join the reply only to the columns it sent. A turn
can then finish the count without another worker message. Slot zero represents the absent domain (the published hash of an empty string).
The wire carries 32 hash bits. Two domains with the same hash share a slot. The counts
are exact over the identities the edition publishes.

Each turn clears two byte arrays and skips rows outside the chosen language and cap.
The first matching row for a slot or language increments its count and marks it seen.
Pre-marking slot zero and language 255 keeps unknown values out of the distinct totals.
The report itself still counts. The same squared chord and inclusive rim drive both the
readout and the headline selector. A query costs one pass over the loaded rows and
allocates only its small reply. The next turn reuses the same input and mark arrays.
It clears the marks first, so no count carries over from one turn to the next.

Point rows carry no story-group identity. The reader groups the titles it has actually
loaded and labels that count separately. Neither a city tag nor the fraction of city-tagged
reports measures confidence that an event happened there.

The property test compares a succession of queries against independent sets and
`containsRow`, crossing shard boundaries, the date line and the poles. A separate test
checks that points exactly on the rim count, and that they drop out when the cap shrinks
slightly. The browser gate feeds the production kernel a dense group of points and a global
background at the reader's desktop and phone point limits. It measures warm readout queries
with the phone page at sixfold CPU throttling. Initial registration is timed separately.
