import type {GeoJSONSource, Map as LibreMap} from "maplibre-gl";
import {vectorsFor, type CoverageEntry} from "./coverage";
import {coordinatesAt} from "./news-point";
import {findStoryPoint, type StoryId, type StoryPoint} from "./story-point";

const layer = "listed-city-headlines";
const key = ({iv, key}: StoryId) => iv + "/" + key;

/** Only the visible representatives of the bounded city query enter this source. */
export function createTopicPoints(map: LibreMap) {
  map.addSource(layer, {type:"geojson", data:{type:"FeatureCollection", features:[]}});
  map.addLayer({id:layer, type:"circle", source:layer,
    layout:{"circle-sort-key":["-", ["get","rank"]]},
    paint:{"circle-radius":6, "circle-color":"#FFD189", "circle-stroke-width":2,
      "circle-stroke-color":"#332314", "circle-pitch-alignment":"viewport"}}, "graticule");
  const source = map.getSource<GeoJSONSource>(layer);
  if (!source) throw new Error("Topic point source is unavailable");
  let points = new Map<string, StoryPoint>();
  return {
    update(entries: readonly CoverageEntry[], rows: readonly StoryId[]) {
      points = new Map();
      const cities = new Set<string>();
      const features = rows.flatMap((id, rank) => {
        const point = findStoryPoint(entries,id);
        if (!point) return [];
        points.set(key(id),point);
        const {longitude,latitude} = coordinatesAt(vectorsFor(point.entry),point.row);
        const city = longitude + "/" + latitude;
        if (cities.has(city)) return [];
        cities.add(city);
        return [{type:"Feature" as const, geometry:{type:"Point" as const,coordinates:[longitude,latitude]},
          properties:{identity:key(id),rank}}];
      });
      // Stop drawing the previous result while the worker indexes the new batch.
      map.setLayoutProperty(layer,"visibility","none");
      const current = points;
      if (points.size) void source.setData({type:"FeatureCollection",features}).then(() => {
        if (current === points && map.getLayer(layer)) map.setLayoutProperty(layer,"visibility","visible");
      }).catch(() => {
        // A removed map can cancel the pending worker update.
        if (current === points) points.clear();
      });
    },
    destroy() { points = new Map(); },
    find(id: StoryId) { return points.get(key(id)) ?? null; },
    pick(x:number,y:number,radius:number) {
      if (!points.size) return null;
      const options = {layers:[layer]};
      const direct = map.queryRenderedFeatures([x,y], options);
      const hits = direct.length ? direct : map.queryRenderedFeatures([[x-radius,y-radius],[x+radius,y+radius]],options);
      // At one city several headlines may overlap. Prefer the first listed representative.
      const selected = hits.sort((a,b) => a.properties.rank - b.properties.rank)
        .find(hit => points.has(hit.properties.identity));
      return selected ? points.get(selected.properties.identity) ?? null : null;
    },
  };
}
