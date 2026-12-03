import type {Map as LibreMap} from "maplibre-gl";
import labels from "./country-labels.json";

/** The pinned low-zoom archive omits its places layer on the whole planet. */
export function addGlobeLabels(map: LibreMap) {
  const countries = labels as [string, number, number, number, number][];
  map.addSource("country-names", {
    type:"geojson", data:{type:"FeatureCollection", features:countries.map(
      ([name,lon,lat,rank,minZoom]) => ({
        type:"Feature", geometry:{type:"Point", coordinates:[lon,lat]},
        properties:{name:name === "United States of America" ? "United States" : name,rank,minZoom},
      }),
    )},
  });
  map.addLayer({
    id:"country-names", type:"symbol", source:"country-names", maxzoom:3.5,
    filter:["<=", ["get","minZoom"], ["+", ["zoom"], 2.2]],
    layout:{
      "text-field":["get","name"], "text-font":["Arial","Helvetica Neue","sans-serif"],
      "text-size":["interpolate",["linear"],["zoom"],0,10.5,3,13],
      "text-letter-spacing":0.04, "text-padding":4, "text-max-width":9, "symbol-sort-key":["get","rank"],
    },
    paint:{"text-color":"#f7f6e9","text-halo-color":"#101a20","text-halo-width":1.7},
  });
}
