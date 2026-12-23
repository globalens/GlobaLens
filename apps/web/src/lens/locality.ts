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
  // Headlines hardly ever use the catalogue's full name for these countries.
  ["United Kingdom, United Kingdom", ["UK", "U.K.", "Britain", "Great Britain"]],
  ["United States of America, United States of America", ["United States", "USA", "US", "U.S."]],
  ["United Arab Emirates, United Arab Emirates", ["UAE"]],
  ["Czechia, Czechia", ["Czech Republic"]],
  ["Turkey, Turkey", ["Türkiye"]],
]);

const word = "[\\p{L}\\p{M}\\p{N}]";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A comma and a capital letter prove nothing about a city: "in Cairo, Egypt" and "in Cairo, Reuters
// reports" are located there. What marks a namesake is another country's subdivision after the name:
// "Cairo, N.Y.", "Paris, Texas", "London, Ont.". These lists cover where most well-known cities have
// one. Washington is left out because a headline also uses it for the government.
const subdivisions: Readonly<Record<string, readonly string[]>> = {
  "United States of America": (
    "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|" +
    "Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|" +
    "New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|" +
    "South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|West Virginia|Wisconsin|Wyoming|" +
    "Ala.|Ariz.|Ark.|Calif.|Colo.|Conn.|Del.|Fla.|Ga.|Ill.|Ind.|Kan.|Ky.|La.|Md.|Mass.|Mich.|Minn.|Miss.|Mo.|Mont.|Neb.|Nev.|" +
    "N.H.|N.J.|N.M.|N.Y.|N.C.|N.D.|Okla.|Ore.|Pa.|R.I.|S.C.|S.D.|Tenn.|Vt.|Va.|Wash.|W.Va.|Wis.|Wyo.|" +
    "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|" +
    "TN|TX|UT|VT|VA|WV|WI|WY|DC").split("|"),
  Canada: (
    "Alberta|British Columbia|Manitoba|New Brunswick|Newfoundland|Nova Scotia|Ontario|Prince Edward Island|Quebec|Québec|Saskatchewan|" +
    "Yukon|Northwest Territories|Nunavut|Alta.|B.C.|Man.|N.B.|N.L.|N.S.|Ont.|P.E.I.|Que.|Sask.|AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT"
  ).split("|"),
  Australia: ("New South Wales|Victoria|Queensland|South Australia|Western Australia|Tasmania|Northern Territory|" +
    "Australian Capital Territory|NSW|Qld|Vic.|Tas.").split("|"),
  "United Kingdom": ["England", "Scotland", "Wales", "Northern Ireland"],
};
const namesakes = new Map<string, RegExp>();
/** The start of the text after a city's name, when it names a subdivision of another country. */
function namesakeQualifier(country: string): RegExp {
  let qualifier = namesakes.get(country);
  if (!qualifier) {
    // A country's own name confirms its city: "Tbilisi, Georgia" is not a namesake of Georgia, USA.
    const terms = Object.entries(subdivisions).filter(([home]) => home !== country)
      .flatMap(([, list]) => list).filter(term => term !== country);
    // "Cairo, Greene County, New York": a county may stand between the name and the subdivision.
    const county = "\\p{Lu}[\\p{L}'’.-]*(?:\\s+\\p{Lu}[\\p{L}'’.-]*){0,2}\\s+County\\s*[,，(（]\\s*";
    qualifier = new RegExp("^\\s*[,，(（]\\s*(?:" + county + ")?(?:" + terms.map(escape).join("|") + ")(?!" + word + ")", "u");
    namesakes.set(country, qualifier);
  }
  return qualifier;
}

const spellings = (name: string, country: string) => [name, ...(variants.get(name + ", " + country) ?? [])];

/** Positive geographic language in a headline. A city in a masthead, company or song title
 * alone says little about the location of its story. Keep unrecognized phrasing in normal order. */
export function localityMatcher(city: string, country: string): (text: string) => boolean {
  const names = spellings(city, country);
  const name = "(?:" + names.map(escape).join("|") + ")";
  const boundary = "(?<!" + word + ")";
  const end = "(?!" + word + "|[-‐‑])";
  const occurrence = new RegExp(boundary + name + end, "giu");
  const namesake = namesakeQualifier(country);
  const location = new RegExp(boundary + "(?:in|near|across|outside|around|à|en|em|в|у)\\s+" + (city === country ? "(?:the\\s+)?" : "") + name + end, "iu");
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
    const whole = text.slice(0, 768).normalize("NFC").split(/[|｜]/u,1)[0]?.trim() ?? "";
    // Hide a name that another country's subdivision follows, so that no rule below can use it.
    const headline = whole.replace(occurrence, (found, at: number) =>
      namesake.test(whole.slice(at + found.length)) ? "\uFFFC" : found);
    const located = location.exec(headline);
    // A following capitalized name may be an organization, e.g. “in Tokyo Electric”.
    // "In us" is not the country.
    return (!!located && !/\bus$/.test(located[0]) && !/^\s+\p{Lu}/u.test(headline.slice(located.index + located[0].length))) ||
      civic.test(headline) || decision.test(headline) || event.test(headline) || namedEvent.test(headline) || dateline.test(headline) || !!japanese?.test(headline);
  };
}

/** Every name that a list's headlines can have because of where they are, not because of what happened:
 * the city's, its country's, and those of the country's states, in the spellings known here. */
export const placeNames = (place: string, country: string) => [...spellings(place, country), ...spellings(country, country),
  // Without the abbreviations: "Miss." and "Ill." are words too.
  ...(subdivisions[country] ?? []).filter(name => /\p{Ll}{3}/u.test(name) && !name.endsWith("."))];

// "In Georgia" in an English headline is far likelier the American state, so it proves nothing for Tbilisi.
const ambiguousCountries = new Set(["Georgia", ""]);

export async function localityForCap(cap: LensCap) {
  const {placeInRing} = await import("../reader/place-names");
  const [x,y,z] = cap.center;
  const degrees = 180 / Math.PI;
  const radius = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(cap.chordSquared) / 2));
  const place = await placeInRing(Math.atan2(y,x) * degrees, Math.atan2(z,Math.hypot(x,y)) * degrees, radius);
  return place ? {names:placeNames(place.city, place.country),
    city:localityMatcher(place.city, place.country),
    country:ambiguousCountries.has(place.country) ? undefined : localityMatcher(place.country, place.country)} : undefined;
}
