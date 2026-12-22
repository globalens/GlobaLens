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

export const WORLDWIDE_SEARCH = "reader-worldwide-search";
/** Search the current topic everywhere, for a list that found nothing in its area. */
export const searchWorldwide = () => window.dispatchEvent(new Event(WORLDWIDE_SEARCH));
