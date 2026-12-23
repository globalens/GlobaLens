// How far apart the news places are around each place. A light may be as clear as its room allows (ADR-0041).

/** Places within this angle count as neighbours, the nearest ones most. In radians: about 450 km. */
export const REACH = 0.07;
/** Neighbours are counted in groups this wide, so that a crowded continent costs little more than an empty one. */
const GROUP = 0.02;

/**
 * The typical distance from each place to the next one, in radians. A place alone gets REACH.
 * It changes smoothly from place to place, so two neighbours are always drawn by nearly the same rule.
 */
export function placeRoom(vectors: Float32Array): Float32Array {
  const places = vectors.length / 3;
  const wide = 2 * Math.ceil(1 / REACH) + 5;
  const cell = (x: number, y: number, z: number) => (x * wide + y) * wide + z;
  const index = (value: number) => Math.floor((value + 1) / REACH) + 1;

  // The middle and the size of each group.
  const groupOf = new Map<string, number[]>();
  for (let place = 0; place < places; place++) {
    const x = vectors[3 * place] as number, y = vectors[3 * place + 1] as number, z = vectors[3 * place + 2] as number;
    const key = Math.floor(x / GROUP) + "/" + Math.floor(y / GROUP) + "/" + Math.floor(z / GROUP);
    const group = groupOf.get(key);
    if (group) { group[0] = (group[0] as number) + x; group[1] = (group[1] as number) + y; group[2] = (group[2] as number) + z; group[3] = (group[3] as number) + 1; }
    else groupOf.set(key, [x, y, z, 1]);
  }
  const cells = new Map<number, number[]>();
  for (const [sx = 0, sy = 0, sz = 0, size = 1] of groupOf.values()) {
    const x = sx / size, y = sy / size, z = sz / size;
    const key = cell(index(x), index(y), index(z));
    const list = cells.get(key);
    if (list) list.push(x, y, z, size); else cells.set(key, [x, y, z, size]);
  }

  const nearby = new Map<number, number[]>();
  const around = (x: number, y: number, z: number) => {
    const key = cell(x, y, z);
    let list = nearby.get(key);
    if (!list) {
      list = [];
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++)
        for (const value of cells.get(cell(x + i, y + j, z + k)) ?? []) list.push(value);
      nearby.set(key, list);
    }
    return list;
  };
  const room = new Float32Array(places);
  for (let place = 0; place < places; place++) {
    const x = vectors[3 * place] as number, y = vectors[3 * place + 1] as number, z = vectors[3 * place + 2] as number;
    const list = around(index(x), index(y), index(z));
    let neighbours = 0;
    for (let i = 0; i < list.length; i += 4) {
      const dx = (list[i] as number) - x, dy = (list[i + 1] as number) - y, dz = (list[i + 2] as number) - z;
      const inside = 1 - (dx * dx + dy * dy + dz * dz) / (REACH * REACH);
      if (inside > 0) neighbours += inside * inside * (list[i + 3] as number);
    }
    room[place] = REACH / Math.sqrt(Math.max(1, neighbours));
  }
  return room;
}
