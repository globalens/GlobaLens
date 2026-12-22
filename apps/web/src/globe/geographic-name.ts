/** Natural Earth's low-resolution atlas is a fallback for missing admin tiles and the static globe.
 * Bounds and rings use integer thousandths of a degree, matching gen-geographic-names.py.
 * Polygons arrive ordered by specificity, with inland water first, then land and marine areas. */
type Polygon = readonly [name: string, bounds: [number, number, number, number], rings: [number[], ...number[][]]];
type AtlasTile = readonly Polygon[];
const tiles = new Map<string, Promise<AtlasTile>>();
const wrap = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;

export function tileFor(longitude: number, latitude: number): string {
  const column = Math.floor((wrap(longitude) + 180) / 30);
  const row = Math.min(5, Math.max(0, Math.floor((latitude + 90) / 30)));
  return "geographic-names/" + (row * 12 + column) + ".json";
}

function inside(ring: number[], x: number, y: number) {
  let enclosed = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j] as number, ay = ring[j + 1] as number;
    const bx = ring[i] as number, by = ring[i + 1] as number;
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) enclosed = !enclosed;
  }
  return enclosed;
}

export function nameAt(tile: AtlasTile, longitude: number, latitude: number): string | null {
  if (latitude === 90) return "North Pole";
  if (latitude === -90) return "South Pole";
  const x = wrap(longitude) * 1000, y = latitude * 1000;
  for (const [name, [west, south, east, north], rings] of tile) {
    if (x < west || x > east || y < south || y > north) continue;
    if (inside(rings[0], x, y) && !rings.slice(1).some(hole => inside(hole, x, y))) return name;
  }
  return null;
}

/** Whether a name is a sea, a lake or a strait, and whether English puts "the" before it. */
export function fromWater(name: string | null): {article: boolean} | null {
  if (!name || name.includes(",") || /Territor|Islands|Naval|Cosmodrome|km from/.test(name) ||
      !/\b(Ocean|Sea|Gulf|Bay|Straits?|Channel|Sound|Passage|Bight|Inlet|Lakes?|Lagoa?|River)\b/.test(name)) return null;
  return {article: !/^(Lake|Lagoa?)\b(?! of)|(Lake|Bay|Sound|Inlet)$/.test(name)};
}

async function geographicName(longitude: number, latitude: number): Promise<string | null> {
  const path = "/" + tileFor(longitude, latitude);
  let tile = tiles.get(path);
  if (!tile) {
    tile = fetch(path, {credentials:"omit", referrerPolicy:"no-referrer"}).then(response => {
      if (!response.ok) throw new Error("Unavailable geographic names");
      return response.json() as Promise<AtlasTile>;
    });
    tiles.set(path, tile);
  }
  try {
    return nameAt(await tile, longitude, latitude);
  } catch {
    tiles.delete(path);
    return null;
  }
}

/** City names and the atlas are both local. For gaps between generalized coastlines,
 * name a polar region or give the distance to a real place, without claiming land or water. */
export async function viewName(longitude: number, latitude: number): Promise<string> {
  const {nearbyCity, nearestCity} = await import("./places");
  const city = nearbyCity(longitude, latitude);
  if (city) return city.name;
  const atlas = await geographicName(longitude, latitude);
  if (atlas) return atlas;
  if (latitude >= 66.57) return "Arctic";
  if (latitude <= -66.57) return "Antarctic";
  const nearest = nearestCity(longitude, latitude);
  return Math.round(nearest.km).toLocaleString("en-US") + " km from " + nearest.name;
}
