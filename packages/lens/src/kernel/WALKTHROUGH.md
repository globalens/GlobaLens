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
