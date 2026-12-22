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
