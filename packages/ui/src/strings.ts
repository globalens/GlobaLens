// Every string the UI shows, in one module (master plan §4: the UI is English in 3.0, and a later
// language needs no refactor). Components import from here; a test fails on text typed into a
// component. Copy for the plain P1 states is the plan's own (§4 "States"; design note Q7, frame 2).

export const strings = {
  countScope: "Reports placed only in a country, state or region",
  headlines: {
    missingOutlet: "Outlet not reported",
    loadedCopies: "Among the headlines loaded so far",
    matches: "ran it {count} times",
    earliest: "first at",
    time: "at",
    collected: "collected",
    firstCollected: "first collected",
    list: "Headlines from this area",
    older: "Show more headlines",
    country: "Country",
    state: "State",
    region: "Region",
    olderGroup: "older",
    areaEmpty: "No headlines for this area.",
    loading: "Loading headlines…",
    failed: "Couldn’t load headlines for this view.",
    empty: "No headlines from here in this period.",
    limitedEmpty: "No headlines from here among the reports loaded so far.",
    continue: "No headlines found here yet.",
    away: "{distance} km away",
    nearest: "Go to the nearest report",
    nearestWithoutTopic: "Clear the topic and go to the nearest report",
    few: "Little news from here.",
    town: "Go to {place}",
    townReports: "{count} reports",
    allNear: "Show all news near {place}",
    allHere: "Show all news here",
    updating: "Updating headlines…",
    newer: "{count} new reports here.",
    newerOne: "1 new report here.",
    newerTopic: "Newer headlines have arrived.",
    showNewer: "Show",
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
  instrument: {
    name: "News inside the ring",
    report: "report in the ring", reports: "reports in the ring",
    outlet: "outlet", outlets: "outlets", language: "language", languages: "languages",
    match: "headline with this topic", matches: "headlines with this topic",
    within: "within {radius} km", topicTiming: "Clear the topic to measure this.", timing: "Speed of the numbers", toggleTiming: "How fast the numbers follow the globe",
    timingKeys: "Shift+P",
    timingShown: "Speed of the numbers shown", timingHidden: "Speed of the numbers hidden",
    interval: "From a turn of the globe to new numbers", turn: "Turn the globe to measure.", milliseconds: "ms", p95: "or less, 95 times in 100",
    sample: "measurement", samples: "measurements",
  },
  globe: {
    alt: "Globe",
    region: "Globe",
    interactive: "Interactive globe",
    instructions: "Use the arrow keys to move. Hold Shift to move farther. Press [ for a smaller area or ] for a larger area.",
    radius: "Reach of the ring",
    mapHeadline: "Placed using GDELT data",
    tagExplanation: "The report may only mention this place.",
    pinnedTagExplanation: "Placed here using GDELT data. The report may only mention this place.",
    nearPlace: "Near {place}",
    farPlace: "{distance} km from {place}",
    explore: "Every light is a place in the news. Turn the globe.",
    zoom: "Map zoom",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    closeHeadline: "Close map headline",
    storyScrollCue: "More below",
    longHeadline: "This headline isn’t loaded yet.",
    loadHeadline: "Load headline",
    noHeadline: "This report came without a headline.",
    retryCoverage: "Try again",
    coverageLoading: "Finding the news here…",
    coverageFailed: "Couldn’t load the news for this time.",
    coverageUpdateFailed: "Couldn’t update the news. Showing what was loaded before.",
    dayLimit: "This free preview has used up its reads for today. The news is back after midnight UTC.",
    center: "Middle of the ring",
    openWater: "Beyond mapped places",
    staticLens: "Showing reports that mention places within {radius} km of the shared coordinates.",
    mapFailed: "The interactive map is unavailable. You can still read the headlines.",
    coarse: "Showing the low-detail map.",
  },
  about: {
    title: "About this map",
    close: "Close",
    seeing: "What you see",
    light: "A light is a town or city in the news. The more reports, the brighter it is.",
    area: "A tinted country or state has news that can’t be placed more exactly.",
    unlocated: "Around the world, {count} have no clear place.",
    counting: "What the numbers count",
    counted: "Reports that mention a town inside the ring. A report can mention a place without being about it.",
    wider: "{count} more placed only in the country or region.",
    older: "Older lights are drawn too. The numbers leave them out.",
    collected: "Collected by GDELT {range}.",
    where: "Where the ring is",
    credits: "Who made the data",
    more: "More about GlobaLens",
    pages: "Other pages",
    sources: "Sources", stats: "Stats", cost: "Cost", privacy: "Privacy",
  },
  controls: {
    languages: "Source language",
    all: "All",
    allLanguages: "All languages",
    more: "More languages",
    through: "News up to",
    ageMissing: "No news yet",
    clockMissing: "Age unknown",
    seconds: "Data under 1 min old",
    typical: "Most news shows up here {lag} after it is published.",
    lagAll: "1 to 2 hours",
    lagEnglish: "about 2 hours",
    lagTranslated: "about 80 minutes",
    clockHelp: "GDELT collects articles after outlets publish them. The map shows the latest it has for the language you chose.",
    cached: "Loaded earlier",
    englishDelayed: "English news delayed",
    translatedDelayed: "Other languages delayed",
    bothDelayed: "News delayed",
    updatesPaused: "Updates paused",
    pausedShort: "Paused",
    delayedShort: "Delayed",
    savedView: "Saved view",
    savedShort: "Saved",
    savedDay: "Saved day",
    notLive: "not live",
    savedHelp: "This preview shows the news of one saved day, {day} (UTC). It does not update.",
    savedClockHelp: "GDELT collects articles after outlets publish them. The map shows what it had by the end of that day.",
    refreshFailed: "Update failed",
    coverageFailed: "Map update failed",
  },
  panel: {
    label: "News from this area",
    reach: "News within {radius} km of",
    around: "News in and around",
    from: "News from",
    fromThe: "News from the",
    reachPoint: "News within {radius} km of a point",
    fromPoint: "{distance} km {direction} of {place}",
    directions: ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"],
    local: "World",
    moreNews: "More news",
    moreMap: "More map",
  },
  states: {
    loading: "Loading the latest data",
    empty: "No news from here in the last 24 hours.",
    failed: "Couldn’t load the latest data.",
    failedShowing: "Showing data from {time}.",
    retry: "Retry",
    noWebgl: "This browser can show the globe as a still image.",
    paused: "Updates are paused. You can still read what is here.",
    saved: "Saved view from {time}.",
    savedHelp: "It shows the news as it was, and does not update.",
    savedGone: "This saved view is no longer available.",
    savedGoneHelp: "Links to a view last about a day.",
    savedMoved: "The view that this link saved is gone. This is the same place in the day we have.",
    savedFailed: "Couldn’t load this saved view.",
    seeLatest: "See the latest",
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
    osmShort: "© OpenStreetMap",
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

/** The stale badge: per stream, read from the stream stamps in now.json (plan §4 "States"). `{since}` is the moment, for a <time>. */
export function staleCopy(streams: readonly Stream[]): string {
  const what = streams.length === 1 && streams[0] ? `${STREAM_WORDS[streams[0]]} ` : "";
  return `GDELT hasn’t published ${what}since {since}; showing the last good data`;
}

/** Who ran a story: "4 outlets", or "ran it 12 times" for one outlet with many copies (counted over the rows loaded). */
export function copiesLabel(copies: number, outlets: number, namedOnly = false): string {
  return outlets === 1 && !namedOnly ? `ran it ${copies + 1} times` : `${outlets} ${namedOnly ? "named " : ""}${outlets === 1 ? "outlet" : "outlets"}`;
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
  sourcesIntro: "The news comes from GDELT, which collects headlines from outlets around the world. The map is built from the open data below.",
  publishersHeading: "For publishers",
  publishers: "GlobaLens shows an outlet’s headline, its name and a link to the article, and never the article itself. To have your outlet left out, fill in a public form on GitHub. Your headlines are removed within 72 hours.",
  optOut: "Ask to be left out",
  optOutUrl: "https://github.com/globalens/GlobaLens/issues/new?template=publisher-opt-out.yml",
  privacyHeading: "Privacy",
  privacyIntro: "You can explore the globe without an account. The app sets no cookies and collects no browsing analytics.",
  visitHeading: "Reading the globe",
  requests: "Your browser asks the site and its data host for the map and headline files it needs. Sorting and filtering happen in your browser. The files it asks for can show which part of the world you are looking at.",
  search: "GlobaLens finds places and headlines in your browser, and does not send the words you type. The files it asks for can show which script you type in and, for a worldwide search, a broad group each word belongs to. A topic is also part of the page’s address, so the site receives it when you reload the page or open a link that has one.",
  nearbyCity: "The first view uses your time zone. If you choose Find my nearest city, your browser asks for your location and finds the city on this device. The map and shared links then use the city’s position, not yours.",
  sharedLink: "A shared link includes the map centre, zoom, language and any selected topic, headline or replay time. Anyone who receives the link can open that view.",
  tilesHeading: "The detailed map",
  tiles: "At detailed zoom levels, your browser requests tiles directly from OpenFreeMap. If the GlobaLens basemap is unavailable, OpenFreeMap can also supply the wider view. Its service receives your IP address and the tile coordinates it needs to return the map.",
  providerPolicy: "Read OpenFreeMap’s privacy policy",
  headlinesHeading: "Opening a headline",
  headlines: "GlobaLens displays the original headline, outlet and source link from GDELT. Selecting a headline takes you to the publisher’s website, where its own privacy policy applies.",
  translationHeading: "English lines on your device",
  translation: "When you ask for a translation, your browser’s own translator makes it on your device. The headline is not sent to GlobaLens or to a translation service. Your browser may first download a language pack from its maker, which can see that download. If you choose to translate every headline, your browser remembers the choice on this device until you turn it off.",
} as const;
