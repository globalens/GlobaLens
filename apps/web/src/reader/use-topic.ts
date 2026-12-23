import { useSyncExternalStore } from "react";
import { replaceView } from "../globe/view-state";
import { cleanTopic } from "./topic";

const changed = "globalens-topic-change";
function subscribe(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener(changed, notify);
  };
}

export function useTopic() {
  return useSyncExternalStore(subscribe, () => cleanTopic(new URL(location.href).searchParams.get("q") ?? ""), () => "");
}

export function selectTopic(text: string) {
  const value = cleanTopic(text);
  replaceView(url => {
    if (value) url.searchParams.set("q", value);
    else url.searchParams.delete("q");
  });
  window.dispatchEvent(new Event(changed));
}

export const OPEN_SEARCH = "reader-open-search";
/** Open the search box with the current topic in it, for a day that has nothing with those words. */
export const openSearch = () => window.dispatchEvent(new Event(OPEN_SEARCH));
