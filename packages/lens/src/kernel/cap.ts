// The renderer and the headline query share one position buffer and one cap (P1 §6.3.1).
const WIRE_SCALE = 32767;
const TO_RADIANS = Math.PI / 180;

/** Decode the x, y and z columns of a points/1 shard, in wire row order. */
export function decodeUnitVectors(x: Int16Array, y: Int16Array, z: Int16Array): Float32Array {
  if (x.length !== y.length || x.length !== z.length) throw new RangeError("unequal vector column lengths");
  const vectors = new Float32Array(3 * x.length);
  for (let row = 0; row < x.length; row++) {
    const qx = x[row] as number;
    const qy = y[row] as number;
    const qz = z[row] as number;
    const length = Math.hypot(qx, qy, qz);
    // Rounding three components to the nearest integer can move the length by at most √3/2.
    if (Math.abs(length - WIRE_SCALE) > Math.sqrt(3) / 2) {
      throw new RangeError(`invalid quantized unit vector at row ${row}`);
    }
    const offset = row * 3;
    vectors[offset] = qx / length;
    vectors[offset + 1] = qy / length;
    vectors[offset + 2] = qz / length;
  }
  return vectors;
}

export interface LensCap {
  /** Float32 uniform values, in the writer's frame: Greenwich, 90° east, North Pole. */
  readonly center: readonly [number, number, number];
  readonly chordSquared: number;
}

/** Compile the unprojected reticle centre in degrees and the centre-to-rim angle in radians. */
export function createLensCap(longitude: number, latitude: number, radiusRadians: number): LensCap {
  if (!Number.isFinite(longitude) || !(latitude >= -90 && latitude <= 90)) {
    throw new RangeError("invalid cap centre");
  }
  if (!(radiusRadians >= 0 && radiusRadians <= Math.PI)) throw new RangeError("invalid cap radius");
  const lon = (longitude % 360) * TO_RADIANS;
  const lat = latitude * TO_RADIANS;
  const across = Math.cos(lat);
  return {
    center: [Math.fround(across * Math.cos(lon)), Math.fround(across * Math.sin(lon)), Math.fround(Math.sin(lat))],
    // The entire sphere includes every antipode, even if float32 rounding pushes its
    // squared chord just above four.
    chordSquared: radiusRadians === Math.PI ? Infinity : Math.fround(4 * Math.sin(radiusRadians / 2) ** 2),
  };
}

/** Apply the inclusive chord test to one decoded row, without allocating per point. */
export function containsRow(cap: LensCap, vectors: Float32Array, row: number): boolean {
  const offset = row * 3;
  if (!Number.isInteger(row) || row < 0 || offset + 2 >= vectors.length) throw new RangeError("invalid vector row");
  const dx = (vectors[offset] as number) - cap.center[0];
  const dy = (vectors[offset + 1] as number) - cap.center[1];
  const dz = (vectors[offset + 2] as number) - cap.center[2];
  return dx * dx + dy * dy + dz * dz <= cap.chordSquared;
}
