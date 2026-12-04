import index from "./place-index.json";

export interface Place { name: string; latitude: number; longitude: number }
type City = readonly [city: string, country: string, lon: number, lat: number, zone: string, capital: number];
const regions = index.regions as [country:string, zone:string][];
const origins = new Map<number, readonly [number, number]>();
const cities: City[] = index.name.map((name, i) => {
  const region = index.region[i], longitude = index.longitude[i], latitude = index.latitude[i], capital = index.capital[i];
  const location = region === undefined ? undefined : regions[region];
  if (region === undefined || !location || longitude === undefined || latitude === undefined || capital === undefined) {
    throw new Error("Incomplete city in the place catalogue");
  }
  const origin = origins.get(region);
  if (!origin) origins.set(region, [Math.floor(longitude / 1000) * 1000, Math.floor(latitude / 1000) * 1000]);
  const lon = longitude + (origin?.[0] ?? 0);
  const lat = latitude + (origin?.[1] ?? 0);
  return [name, location[0], lon / 1000, lat / 1000, location[1], capital];
});
const fold = (text: string) => text.normalize("NFKD").replace(/\p{Mark}/gu, "").toLowerCase().trim();
function display([city, country, longitude, latitude]: City): Place {
  const shortCountry = country === "United States of America" ? "United States" : country;
  return {name: city === shortCountry ? city : city + ", " + shortCountry, longitude, latitude};
}

export function searchPlaces(input: string): Place[] {
  const term = fold(input);
  if (!term) return [];
  const found: {place: Place; rank: number}[] = [];
  const countries = new Set<string>();
  for (const city of cities) {
    const [name, country, longitude, latitude, , capital] = city;
    const cityKey = fold(name);
    const countryKey = fold(country);
    if (capital && !countries.has(country) && countryKey.includes(term)) {
      found.push({place: {name: country, longitude, latitude}, rank: countryKey === term ? 0 : 3});
      countries.add(country);
    }
    const qualified = cityKey + ", " + countryKey;
    if (qualified.includes(term)) found.push({place: display(city), rank: cityKey === term ? 0 : cityKey.startsWith(term) ? 1 : 4});
  }
  return found.sort((a,b) => a.rank-b.rank).slice(0,8).map(hit => hit.place);
}

const oldZones: Readonly<Record<string, string>> = {
  "Asia/Calcutta": "Asia/Kolkata", "Europe/Kiev": "Europe/Kyiv", "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
};

/** Coarse, local-only hint. An IANA zone identifies a region rather than someone's precise location. */
export function zoneAnchor(zone: string, offsetLongitude: number): Pick<Place,"longitude" | "latitude"> {
  const canonical = oldZones[zone] ?? zone;
  const cityName = fold((canonical.split("/").at(-1) ?? "").replaceAll("_", " "));
  const candidates = cities.filter(city => (oldZones[city[4]] ?? city[4]) === canonical);
  const best = candidates.find(city => fold(city[0]) === cityName) ??
    cities.find(city => fold(city[0]) === cityName) ?? candidates[0];
  return best ? {longitude:best[2], latitude:best[3]} : {longitude:offsetLongitude, latitude:20};
}

const radians = Math.PI / 180;
const cityVectors = cities.map(([, , lon, lat]) => [Math.cos(lat*radians)*Math.cos(lon*radians),
  Math.cos(lat*radians)*Math.sin(lon*radians), Math.sin(lat*radians)] as const);

/** Only name a city when a settled point is actually near its published coordinates.
 * Small coastal cities can disappear from the low-zoom polygon tiles. */
export function nearbyCity(longitude: number, latitude: number, radiusKm = 28): (Place & {city: string; country: string}) | null {
  const x = Math.cos(latitude*radians)*Math.cos(longitude*radians);
  const y = Math.cos(latitude*radians)*Math.sin(longitude*radians), z = Math.sin(latitude*radians);
  let best = Math.cos(radiusKm / 6371);
  let winner: City | undefined;
  cityVectors.forEach(([cx,cy,cz], index) => {
    const dot = cx*x + cy*y + cz*z;
    if (dot > best) { best = dot; winner = cities[index]; }
  });
  return winner ? {...display(winner), city:winner[0], country:winner[1]} : null;
}
