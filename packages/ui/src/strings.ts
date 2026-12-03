// Every string the UI shows, in one module (master plan §4: the UI is English in 3.0, and a later
// language needs no refactor). Components import from here; a test fails on text typed into a
// component. Copy for the plain P1 states is the plan's own (§4 "States"; design note Q7, frame 2).

export const strings = {
  headlines: {
    missingOutlet: "Outlet not reported",
    loadedCopies: "From loaded headlines",
    first: "first",
    list: "Headlines in the Lens",
    older: "Load older",
    country: "Country-level coverage",
    state: "State-level coverage",
    region: "Region-level coverage",
    areaEmpty: "No headlines are available for this group.",
    loading: "Loading headlines…",
    failed: "Couldn’t load headlines for this view.",
    empty: "No city headlines in this view.",
    limitedEmpty: "No city headlines in the loaded intervals.",
    continue: "No matching headlines in this batch. Load older to continue.",
    updating: "Updating headlines…",
    failedShowing: "Couldn’t update headlines. Showing the last loaded view.",
  },
  meta: {
    title: "GlobaLens",
    description: "A globe of the world’s news coverage, built from the GDELT Project’s open data.",
  },
  brand: {
    name: "GlobaLens",
    home: "GlobaLens, the globe",
  },
  globe: {
    alt: "Globe",
    region: "Globe",
    interactive: "Interactive globe",
    instructions: "Use the arrow keys to move. Hold Shift to move farther. Press [ for a smaller area or ] for a larger area.",
    radius: "Lens radius",
    mapHeadline: "Headline at this point",
    explore: "Turn the globe to read another place",
    zoom: "Map zoom",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    closeHeadline: "Close map headline",
    longHeadline: "More headline data is available for this point.",
    loadHeadline: "Load headline",
    noHeadline: "No original headline is available for this report.",
    retryCoverage: "Retry coverage",
    coverageLoading: "Loading the coverage window…",
    coverageFailed: "Couldn’t load coverage for this window.",
    coverageUpdateFailed: "Couldn’t update coverage. Showing the previous window.",
    center: "Lens centre",
    auto: "auto",
    key: "Map key",
    openWater: "Open water or unmapped area",
    city: "City-level · a disc at the place",
    area: "Country or region · a wash over the area",
    unlocated: "Unlocated · counted, not drawn",
    scanning: "Scanning…",
    staticLens: "Showing headlines within 3,000 km of the shared coordinates.",
    mapFailed: "Map unavailable. Showing the first-paint globe.",
    coarse: "Showing the low-detail map.",
  },
  controls: {
    languages: "Source language",
    all: "All",
    more: "More languages",
    through: "Published interval",
    ageMissing: "No interval yet",
    clockMissing: "Data age unavailable",
    seconds: "Data under 1 min old",
    typical: "Typical crawl lag",
    lagAll: "≈ 1–2 h",
    lagEnglish: "≈ 2 h",
    lagTranslated: "≈ 80 min",
    clockHelp: "Data age uses the latest published interval in the selected GDELT stream. Typical crawl lag is a historical estimate of the time between article publication and GDELT observing it.",
    cached: "Cached",
    englishDelayed: "English feed delayed",
    translatedDelayed: "Translated feed delayed",
    bothDelayed: "Both feeds delayed",
    updatesPaused: "Updates paused",
    refreshFailed: "Update failed",
    coverageFailed: "Coverage update failed",
  },
  panel: {
    label: "In the Lens",
    eyebrow: "In the Lens",
    expand: "Show more of the list",
    more: "Show more ↑",
    less: "Show less ↓",
    collapse: "Show less of the list",
  },
  states: {
    loading: "Loading the latest data",
    empty: "No located coverage here in 24 h.",
    failed: "Couldn’t load the latest data.",
    failedShowing: "Showing data from {time}.",
    retry: "Retry",
    noWebgl: "The SVG globe stays, with this list.",
    paused: "Live updates paused; history and cached pages still work",
  },
  attribution: {
    sources: "Sources",
    label: "Sources",
    gdelt: "GDELT",
    gdeltTitle: "Source: The GDELT Project",
    naturalEarth: "Natural Earth",
    naturalEarthTitle: "Made with Natural Earth",
    protomaps: "Protomaps",
    osm: "© OpenStreetMap contributors",
    openFreeMap: "OpenFreeMap",
    openMapTiles: "© OpenMapTiles",
  },
  notFound: {
    title: "Page not found",
    body: "There is nothing at this address.",
    back: "Back to the globe",
  },
} as const;

export type Stream = "english" | "translated";

const STREAM_WORDS: Record<Stream, string> = {
  english: "English articles",
  translated: "translated articles",
};

/** The stale badge: per stream, read from the stream stamps in now.json (plan §4 "States"). */
export function staleCopy({ streams, sinceUtc }: { streams: readonly Stream[]; sinceUtc: string }): string {
  const what = streams.length === 1 && streams[0] ? `${STREAM_WORDS[streams[0]]} ` : "";
  return `GDELT hasn’t published ${what}since ${sinceUtc} UTC; showing the last good data`;
}

/** "+11 copies · 4 outlets" (plan §4; design note Q10: counted over the rows loaded). */
export function copiesLabel(copies: number, outlets: number, namedOnly = false): string {
  return `+${copies} ${copies === 1 ? "copy" : "copies"} · ${outlets} ${namedOnly ? "named " : ""}${outlets === 1 ? "outlet" : "outlets"}`;
}

/** Split a template around {name} placeholders, so a value can be an element, not only text. */
export function interpolate<T>(template: string, values: Record<string, T>): (string | T)[] {
  const out: (string | T)[] = [];
  let last = 0;
  for (const match of template.matchAll(/\{(\w+)\}/g)) {
    const name = match[1] ?? "";
    if (!(name in values)) throw new Error(`interpolate: no value for {${name}}`);
    if (match.index > last) out.push(template.slice(last, match.index));
    out.push(values[name] as T);
    last = match.index + match[0].length;
  }
  if (last < template.length) out.push(template.slice(last));
  return out;
}


export function dataAgeLabel(minutes: number): string {
  const n = Math.max(0, Math.floor(minutes));
  if (n === 0) return strings.controls.seconds;
  if (n < 60) return `Data ${n} min old`;
  if (n < 1440) return `Data ${Math.floor(n / 60)} h old`;
  return `Data ${Math.floor(n / 1440)} d old`;
}

/** Copy for the static information pages. */
export const information = {
  about: "About GlobaLens",
  sourcesHeading: "Sources and attributions",
  sourcesIntro: "GDELT supplies the news records. The map combines public geographic data with tiles from the sources below.",
  privacyHeading: "Privacy",
  privacyIntro: "You can explore the globe without an account. The app sets no cookies and collects no browsing analytics.",
  visitHeading: "Reading the globe",
  requests: "Your browser asks the site and its data host for the map, coverage and headline files it needs. Filtering and ranking happen in your browser. The requested files can indicate which part of the world you are viewing.",
  sharedLink: "A shared link includes the map centre, zoom and selected language. Anyone who receives the link can open that view.",
  tilesHeading: "Map tiles",
  tiles: "At detailed zoom levels, your browser requests tiles directly from OpenFreeMap. If the GlobaLens basemap is unavailable, OpenFreeMap can also supply the wider view. Its service receives your IP address and the tile coordinates it needs to return the map.",
  providerPolicy: "Read OpenFreeMap’s privacy policy",
  headlinesHeading: "Opening a headline",
  headlines: "GlobaLens displays the original headline, outlet and source link from GDELT. Selecting a headline takes you to the publisher’s website, where its own privacy policy applies.",
} as const;
