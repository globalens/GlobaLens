import {formatClock,formatMoment,readerStrings as copy} from "@globalens/ui";
import {pageZone,pageZoneName} from "../data/zone";

export const HOUR = 3_600_000;
export const storyCollectionHour = (iv:number) => Math.floor(iv / 4) * HOUR;
export type WindowSpan = 1 | 6 | 24;
export interface Edition { at: number | null; span: WindowSpan }
export const latestEdition: Edition = {at:null, span:24};
const hourStart = (time: number) => Math.floor(time / HOUR) * HOUR;

export function readEdition(url: URL): Edition {
  const raw = url.searchParams.get("at");
  const parsed = raw && /^\d{4}-\d\d-\d\dT\d\d$/.test(raw) ? Date.parse(raw + ":00:00Z") : NaN;
  const at = Number.isFinite(parsed) && new Date(parsed).toISOString().startsWith(raw ?? "") ? parsed : null;
  const span = url.searchParams.get("span");
  return {at, span:span === "1" ? 1 : span === "6" ? 6 : 24};
}

export function writeEdition(url: URL, {at, span}: Edition) {
  if (at === null) url.searchParams.delete("at");
  else url.searchParams.set("at", new Date(at).toISOString().slice(0,13));
  if (span === 24) url.searchParams.delete("span");
  else url.searchParams.set("span", String(span));
}

/** Compacted hours cannot split their aggregate area counts. Historical window selection
 * therefore ends at the last quarter-hour of the chosen hour. */
export function editionEnd(latest: number, at: number | null) {
  return at === null ? latest : Math.min(latest, hourStart(at) + HOUR - 15 * 60_000);
}


/** Closed hours consist of four quarter-hour GDELT collection intervals. */
export function collectionRange(edition:Edition, latest:number, firstHour?:number) {
  const end = editionEnd(latest,edition.at);
  const start = Math.min(end,Math.max(firstHour ?? -Infinity,end - edition.span*HOUR + HOUR/4));
  return formatCollectionRange(start,end);
}

/** "9 Nov 23:00 to 10 Nov 15:45, your time" (", UTC" on a saved day). The second day is named only when it is another one,
 * and a single quarter-hour is one time. */
export function formatCollectionRange(start:number, end:number, timeZone:string|undefined=pageZone()) {
  const from = formatMoment(start,timeZone);
  return (start === end ? from : copy.range.replace("{from}", from).replace("{to}", formatClock(end,start,timeZone)))
    + zoneSuffix();
}
export const zoneSuffix = () => ", " + pageZoneName();

/** Bounds of the shared entries used for counts. Their timestamps may have gaps. */
export function countCollectionRange(entries: readonly {stamps: readonly string[]}[], shared = entries.length) {
  let first = "", last = "";
  for (const {stamps} of entries.slice(0,shared)) for (const stamp of stamps) {
    if (!first || stamp < first) first = stamp;
    if (stamp > last) last = stamp;
  }
  return first ? formatCollectionRange(Date.parse(first),Date.parse(last)) : "";
}
