import {useEffect, useState} from "react";
import {nearestPlace, searchPlaces, type Place} from "../globe/places";
import {allPlaceNames, placeRegions, placeTowns} from "./place-names";

/** The place that words without any headline may have meant: "Johanesburg". The search box shows the same
 * one while someone types, but Enter goes past it. */
export function useSuggestion(topic: string, wanted: boolean): Place | null {
  const [found, setFound] = useState<{topic: string; place: Place | null} | null>(null);
  useEffect(() => {
    if (!wanted || !topic) return;
    let active = true;
    void Promise.all([allPlaceNames(topic), placeTowns(), placeRegions()]).then(([names, towns, regions]) => {
      if (active) setFound({topic, place:searchPlaces(topic, names, towns, regions)[0] ?? nearestPlace(topic, regions)});
    }).catch(() => {/* The page is complete without it. */});
    return () => { active = false; };
  }, [topic, wanted]);
  return wanted && found?.topic === topic ? found.place : null;
}
