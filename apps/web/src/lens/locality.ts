import type {LensCap} from "@globalens/lens/cap";

// Additional exact spellings from Natural Earth's pinned v5.1.2 populated-place record
// (gen-places.py). The two abbreviations are used by the cities themselves:
// https://lacity.gov/ and https://mexicocity.cdmx.gob.mx/e/about/about-mexico-city/
const variants = new Map<string, readonly string[]>([
  ["Tokyo, Japan", ["Tokio", "東京", "东京"]],
  ["Los Angeles, United States of America", ["Los Ángeles", "L.A."]],
  ["Kyiv, Ukraine", ["Kiev", "Київ", "Киев"]],
  ["London, United Kingdom", ["Londres"]],
  ["Mexico City, Mexico", ["Ciudad de México", "CDMX"]],
  ["Kolkata, India", ["Calcutta", "কলকাতা"]],
]);

const word = "[\\p{L}\\p{M}\\p{N}]";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Positive geographic language in a headline. A city in a masthead, company or song title
 * alone says little about the location of its story. Keep unrecognized phrasing in normal order. */
export function localityMatcher(city: string, country: string): (text: string) => boolean {
  const names = [city, ...(variants.get(city + ", " + country) ?? [])];
  const name = "(?:" + names.map(escape).join("|") + ")";
  const boundary = "(?<!" + word + ")";
  const end = "(?!" + word + "|[-‐‑])";
  const location = new RegExp(boundary + "(?:in|near|across|outside|around|à|en|em|в|у)\\s+" + name + end, "iu");
  const civic = new RegExp(boundary + name + "\\s+(?:city\\s+)?(?:council|mayor|municipality|city hall)" + end, "iu");
  // An explicit municipal decision at the start avoids matching a bank or club named for its city.
  const decision = new RegExp("^" + name + "\\s+(?:(?:has|just|has just)\\s+)?(?:approved|adopted|enacted|voted)"+end, "iu");
  const event = new RegExp(boundary + "(?:at|during)\\s+" + name + "\\s+(?:[\\p{L}]+\\s+){0,2}(?:festival|fair|exhibition)" + end, "iu");
  const namedEvent = new RegExp(boundary + name + "\\s+(?:film|music|book|arts)\\s+(?:festival|fair)" + end, "iu");
  const dateline = new RegExp("^" + name + "\\s*[:：]", "iu");
  // The Japanese place separator and geographic particles also work without spaces.
  const nativeNames = country === "Japan" ? names.filter(term => /\p{Script=Han}/u.test(term)) : [];
  const japanese = nativeNames.length
    ? new RegExp(boundary + "(?:" + nativeNames.map(escape).join("|") + ")(?:[・で]|[都府市区](?:が|で|は|主催))", "u") : null;
  return text => {
    // A publisher credit commonly follows the first vertical bar.
    const headline = text.slice(0, 768).normalize("NFC").split(/[|｜]/u,1)[0]?.trim() ?? "";
    const located = location.exec(headline);
    // A following capitalized name may be an organization, e.g. “in Tokyo Electric”.
    return (!!located && !/^\s*(?:[,（(]\s*)?\p{Lu}/u.test(headline.slice(located.index + located[0].length))) ||
      civic.test(headline) || decision.test(headline) || event.test(headline) || namedEvent.test(headline) || dateline.test(headline) || !!japanese?.test(headline);
  };
}

export async function localityForCap(cap: LensCap) {
  const {nearbyCity} = await import("../globe/places");
  const [x,y,z] = cap.center;
  const degrees = 180 / Math.PI;
  const radius = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(cap.chordSquared) / 2));
  const place = nearbyCity(Math.atan2(y,x) * degrees, Math.atan2(z,Math.hypot(x,y)) * degrees, Math.min(radius,28));
  return place ? {city:localityMatcher(place.city, place.country), country:localityMatcher(place.country, place.country)} : undefined;
}
