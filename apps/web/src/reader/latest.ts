import {withReaderState} from "./share";
import {pushPlace} from "./world-history";

/** Leave a saved view for the latest edition, keeping the place, language, topic and drawer.
 * This is a new history entry, so Back returns to the saved view. */
export function openLatest(drawer:"peek"|"half"|"full") {
  const url = new URL(location.href);
  for (const key of ["edition","pass","at","span"]) url.searchParams.delete(key);
  withReaderState(url,drawer,null);
  pushPlace(url);
  // Every reader of the URL already restores itself on a history move.
  window.dispatchEvent(new PopStateEvent("popstate",{state:history.state}));
}

/** The same view of the one day that a free preview has, for a link whose own files are gone. */
export function inSavedDay(link:URL, day:string) {
  const url = new URL(link);
  for (const key of ["edition","pass"]) url.searchParams.delete(key);
  if (!url.searchParams.get("at")?.startsWith(day)) for (const key of ["at","span"]) url.searchParams.delete(key);
  return url;
}

/** Opens it in this history entry: Back must not lead to a link that cannot open. */
export function openSavedDay(day:string) {
  history.replaceState(history.state,"",inSavedDay(new URL(location.href),day));
  window.dispatchEvent(new PopStateEvent("popstate",{state:history.state}));
}
