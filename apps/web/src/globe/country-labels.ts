import type {GeoJSONSource, Map as LibreMap} from "maplibre-gl";
import type {Place} from "./places";
import labels from "./country-labels.json";

/** The pinned low-zoom archive omits its places layer on the whole planet. */
export function addGlobeLabels(map: LibreMap) {
  // The small dark field around the selected city keeps its letters readable even
  // where several thousand overlapping points saturate the map at world scale.
  map.addImage("city-name-field", {width:1, height:1, data:new Uint8Array([12, 22, 29, 245])});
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
    paint:{"text-color":"#f7f6e9","text-halo-color":"#101a20","text-halo-width":2.6},
  });
}

/** Put the city in the same placement pass as the tile and country labels. */
export function labelCentreCity(map: LibreMap, place: Place | null) {
  const id = "lens-centre-city";
  const features: GeoJSON.Feature<GeoJSON.Point>[] = place ? [{
    type:"Feature", geometry:{type:"Point",coordinates:[place.longitude,place.latitude]},
    properties:{name:place.name.split(",")[0]},
  }] : [];
  const data: GeoJSON.FeatureCollection<GeoJSON.Point> = {type:"FeatureCollection",features};
  const source = map.getSource<GeoJSONSource>(id);
  if (source) {
    void source.setData(data).catch(() => { /* The worker can finish after the map closes. */ });
  } else if (place) {
    map.addSource(id,{type:"geojson",data});
    map.addLayer({
      id,source:id,type:"symbol",maxzoom:3.5,
      layout:{"text-field":["get","name"],"text-font":["Arial","Helvetica Neue","sans-serif"],
        "text-size":13,"text-padding":4,"text-anchor":"bottom","text-offset":[0,-0.75],
        "icon-image":"city-name-field","icon-text-fit":"both","icon-text-fit-padding":[2,4,2,4]},
      paint:{"text-color":"#fff9e9","text-halo-color":"#101a20","text-halo-width":2},
    });
  }
}
