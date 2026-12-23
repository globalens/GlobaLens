import type {ExpressionSpecification, GeoJSONSource, Map as LibreMap} from "maplibre-gl";
import {vectorsFor, type CoverageEntry} from "./coverage";
import {coordinatesAt, type Coordinates} from "./news-point";
import {findStoryPoint, type Light, type ListedStory, type StoryId} from "./story-point";

const layer = "listed-city-headlines";
/** Room for each light among the map's names. */
const ROOM = "listed-room";
/** The layers that write the names of places, from the site's own map and from the finer one. */
const NAMES = ["deep-field/pm/places", "deep-field/omt/places"];
/** A light and the map's name for its town are at most this far apart. */
const BESIDE_METRES = 30_000;
/** Below the light, or above it. The rest of the names stay where they are. */
const giveWay = (places: GeoJSON.Position[]): ExpressionSpecification => ["case",
  ["<", ["distance", {type:"MultiPoint", coordinates:places}], BESIDE_METRES],
  ["literal", ["center",[0,0], "top",[0,1.1], "bottom",[0,-1.1]]], ["literal", ["center",[0,0]]]];
const key = ({iv, key}: StoryId) => iv + "/" + key;
interface Listed { place: Coordinates; opens: Light }

/** Only the visible representatives of the bounded city query enter this source. */
export function createTopicPoints(map: LibreMap) {
  map.addSource(layer, {type:"geojson", data:{type:"FeatureCollection", features:[]}});
  map.addLayer({id:layer, type:"circle", source:layer,
    layout:{"circle-sort-key":["-", ["get","rank"]]},
    paint:{"circle-radius":6, "circle-color":"#FFD189", "circle-stroke-width":2,
      "circle-stroke-color":"#332314", "circle-pitch-alignment":"viewport"}}, "graticule");
  // Labels are placed from the top layer down, and one that would touch a placed one gives way. GDELT puts
  // a whole city at one point, so its name would hide the light.
  if (!map.hasImage(ROOM)) map.addImage(ROOM, {width:18, height:18, data:new Uint8Array(18 * 18 * 4)});
  map.addLayer({id:ROOM, type:"symbol", source:layer, layout:{"icon-image":ROOM, "icon-allow-overlap":true, "icon-padding":0}});
  let lit: GeoJSON.Position[] | null = null;
  const arranged = new Map<string, GeoJSON.Position[] | null>();
  /** The finer map brings its names when it is first needed, so this is asked again at every rest. */
  function arrange() {
    for (const id of NAMES) {
      if (!map.getLayer(id) || (arranged.get(id) ?? null) === lit) continue;
      arranged.set(id, lit);
      map.setLayoutProperty(id, "text-variable-anchor-offset", lit ? giveWay(lit) : undefined);
    }
    const order = map.getLayersOrder();
    if (lit && NAMES.some(id => order.indexOf(id) > order.indexOf(ROOM))) map.moveLayer(ROOM);
  }
  const show = (visibility: "visible" | "none") => { for (const id of [layer, ROOM]) map.setLayoutProperty(id, "visibility", visibility); };
  const source = map.getSource<GeoJSONSource>(layer);
  if (!source) throw new Error("Topic point source is unavailable");
  let points = new Map<string, Listed>();
  return {
    /** Null when no topic is chosen. An empty list is a topic whose rows are not there yet. */
    update(entries: readonly CoverageEntry[], rows: readonly ListedStory[] | null) {
      points = new Map();
      const cities = new Map<string, {identity: string; rank: number}>();
      const features = (rows ?? []).flatMap((id, rank) => {
        const point = findStoryPoint(entries,id);
        const place = point ? coordinatesAt(vectorsFor(point.entry),point.row) : id.place;
        if (!place) return [];
        points.set(key(id),{place, opens:point ?? {...id, place}});
        const {longitude,latitude} = place;
        const city = longitude.toFixed(3) + "/" + latitude.toFixed(3);
        const lit = cities.get(city);
        if (lit) {
          // Several headlines share this light. One of the loaded hours goes first.
          const opens = points.get(lit.identity)?.opens;
          if (point && opens && "place" in opens) lit.identity = key(id);
          return [];
        }
        const properties = {identity:key(id),rank};
        cities.set(city,properties);
        return [{type:"Feature" as const, geometry:{type:"Point" as const,coordinates:[longitude,latitude]}, properties}];
      });
      // Stop drawing the previous result while the worker indexes the new batch.
      show("none");
      // The names wait for the next list, so that they do not jump at every turn of the globe.
      if (!rows || features.length) lit = rows && features.map(({geometry}) => geometry.coordinates);
      arrange();
      const current = points;
      if (points.size) void source.setData({type:"FeatureCollection",features}).then(() => {
        if (current === points && map.getLayer(layer)) show("visible");
      }).catch(() => {
        // A removed map can cancel the pending worker update.
        if (current === points) points.clear();
      });
    },
    arrange,
    destroy() { points = new Map(); },
    /** The place of a listed headline. */
    find(id: StoryId) { return points.get(key(id))?.place ?? null; },
    /** What its card needs. */
    opens(id: StoryId) { return points.get(key(id))?.opens ?? null; },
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
