import type {GeoJSONSource, Map as LibreMap} from "maplibre-gl";
import {vectorsFor, type CoverageEntry} from "./coverage";
import {coordinatesAt, type Coordinates} from "./news-point";
import {findStoryPoint, type ListedStory, type StoryId, type StoryPoint, type UnloadedStory} from "./story-point";

const layer = "listed-city-headlines";
const key = ({iv, key}: StoryId) => iv + "/" + key;
interface Light { place: Coordinates; opens: StoryPoint | UnloadedStory }

/** Only the visible representatives of the bounded city query enter this source. */
export function createTopicPoints(map: LibreMap) {
  map.addSource(layer, {type:"geojson", data:{type:"FeatureCollection", features:[]}});
  map.addLayer({id:layer, type:"circle", source:layer,
    layout:{"circle-sort-key":["-", ["get","rank"]]},
    paint:{"circle-radius":6, "circle-color":"#FFD189", "circle-stroke-width":2,
      "circle-stroke-color":"#332314", "circle-pitch-alignment":"viewport"}}, "graticule");
  const source = map.getSource<GeoJSONSource>(layer);
  if (!source) throw new Error("Topic point source is unavailable");
  let points = new Map<string, Light>();
  return {
    update(entries: readonly CoverageEntry[], rows: readonly ListedStory[]) {
      points = new Map();
      const cities = new Map<string, {identity: string; rank: number}>();
      const features = rows.flatMap((id, rank) => {
        const point = findStoryPoint(entries,id);
        const place = point ? coordinatesAt(vectorsFor(point.entry),point.row) : id.place;
        if (!place) return [];
        points.set(key(id),{place, opens:point ?? {iv:id.iv, key:id.key, place}});
        const {longitude,latitude} = place;
        const city = longitude.toFixed(3) + "/" + latitude.toFixed(3);
        const lit = cities.get(city);
        if (lit) {
          // Several headlines share this light. One that opens here goes before one that needs its hour.
          const opens = points.get(lit.identity)?.opens;
          if (point && opens && "place" in opens) lit.identity = key(id);
          return [];
        }
        const properties = {identity:key(id),rank};
        cities.set(city,properties);
        return [{type:"Feature" as const, geometry:{type:"Point" as const,coordinates:[longitude,latitude]}, properties}];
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
    /** The place of a listed headline. */
    find(id: StoryId) { return points.get(key(id))?.place ?? null; },
    pick(x:number,y:number,radius:number) {
      if (!points.size) return null;
      const options = {layers:[layer]};
      const direct = map.queryRenderedFeatures([x,y], options);
      const hits = direct.length ? direct : map.queryRenderedFeatures([[x-radius,y-radius],[x+radius,y+radius]],options);
      // At one city several headlines may overlap. Prefer the first listed representative.
      const selected = hits.sort((a,b) => a.properties.rank - b.properties.rank)
        .find(hit => points.has(hit.properties.identity));
      return selected ? points.get(selected.properties.identity)?.opens ?? null : null;
    },
  };
}
