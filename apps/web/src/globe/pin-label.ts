import type {GeoJSONSource, Map as LibreMap, SymbolLayerSpecification} from "maplibre-gl";
import {distanceKm, foldPlace, NEARBY_KM, nearbyCity} from "./places";

/** The pin's name and the room the pin takes, in the map's own labelling (the drawing is the marker's). */
export const PIN_LABEL = "pin-label";
/** The name of the city a pin stands beside. */
const BESIDE = "pin-beside";
/** A pin farther than this from a city's middle does not take the city's name. */
const CITY_KM = 10;
/** Below this zoom such a pin still covers the city's own name, so the page writes it next to the pin. */
const CLOSE_ZOOM = 8.5;
/** A town the site's own list leaves out goes by the name the map has for this very spot. */
const SAME_SPOT_KM = 2;
/** Where the map's own names come from: the source, and its layer of places. */
const NAMES = [["protomaps", "places"], ["openmaptiles", "place"], ["country-names", undefined]] as const;

interface MapName {name: string; longitude: number; latitude: number; km: number}

/** The map says "New York" where the list says "New York City". Both names are folded. */
const same = (label: string, shown: string) => !!shown && (shown === label || shown.startsWith(label + " "));

/** What to write at the light, the city it stands beside, and which of the map's names say the same. */
export function pinNames(longitude: number, latitude: number, near: readonly MapName[]) {
  const spot = near.filter(label => label.km <= SAME_SPOT_KM).sort((a, b) => a.km - b.km)[0]?.name ?? "";
  const nearest = nearbyCity(longitude, latitude);
  // The list and the map can put one large city 12 km apart, as they do Istanbul. When the map writes the
  // city's name at this very spot, the pin stands in the city.
  const inCity = !!spot && same(foldPlace(spot), foldPlace(nearest?.city ?? ""));
  const city = inCity ? nearest : nearbyCity(longitude, latitude, CITY_KM);
  const beside = city ? null : nearest;
  const name = city?.city ?? spot;
  const [own, other] = [foldPlace(name), foldPlace(beside?.city ?? "")];
  return {name, beside, again: (zoom: number) => near.filter(label => {
    const folded = foldPlace(label.name);
    return same(folded, own) || zoom < CLOSE_ZOOM && same(folded, other);
  })};
}

function namesNear(map: LibreMap, longitude: number, latitude: number): MapName[] {
  return NAMES.flatMap(([source, sourceLayer]) => !map.getSource(source) ? [] :
    map.querySourceFeatures(source, sourceLayer ? {sourceLayer} : undefined).flatMap(({geometry, properties}) => {
      const name: unknown = properties["name:en"] ?? properties["name_en"] ?? properties["name"];
      const [lon, lat] = geometry.type === "Point" ? geometry.coordinates : [];
      if (typeof name !== "string" || lon === undefined || lat === undefined) return [];
      const km = distanceKm(longitude, latitude, lon, lat);
      return km <= 2 * NEARBY_KM ? [{name, longitude:lon, latitude:lat, km}] : [];
    }));
}

const clear = (width: number, height: number) => ({width, height, data:new Uint8Array(width * height * 4)});

const letters = {
  "text-font":["Arial","Helvetica Neue","sans-serif"], "text-max-width":12, "text-padding":4,
  "text-size":["interpolate", ["linear"], ["zoom"], 1, 13, 11, 15],
} satisfies SymbolLayerSpecification["layout"];
const paint = {"text-color":"#fff9e9", "text-halo-color":"#0a1015", "text-halo-width":3.2};

/** Labels are placed from the top layer down, and one that would touch a placed one gives way. So the
 * pin takes its room first, writes its name under the light, and a clear patch hides that name elsewhere. */
export function createPinLabel(map: LibreMap) {
  let drawn = "";
  function draw(features: GeoJSON.Feature<GeoJSON.Point>[]) {
    const next = JSON.stringify(features);
    if (next === drawn) return;
    drawn = next;
    const data: GeoJSON.FeatureCollection<GeoJSON.Point> = {type:"FeatureCollection", features};
    const source = map.getSource<GeoJSONSource>(PIN_LABEL);
    if (source) {
      void source.setData(data).catch(() => { /* The worker can finish after the map closes. */ });
    } else {
      // The marker's outline: 21 px wide, from the light to 27 px above it.
      map.addImage("pin-room", clear(21, 27));
      map.addImage("name-room", clear(24, 14));
      map.addSource(PIN_LABEL, {type:"geojson", data});
      map.addLayer({
        id:PIN_LABEL, source:PIN_LABEL, type:"symbol", filter:["has","room"],
        layout:{
          "icon-image":["get","room"], "icon-anchor":["match", ["get","room"], "pin-room", "bottom", "center"],
          "icon-allow-overlap":true, "text-allow-overlap":true,
          "text-field":["get","name"], "text-anchor":"top", "text-offset":[0, 0.8], ...letters,
        },
        paint,
      });
      // It finds the side that the pin leaves free.
      map.addLayer({
        id:BESIDE, source:PIN_LABEL, type:"symbol", maxzoom:CLOSE_ZOOM, filter:["has","beside"],
        layout:{"text-field":["get","beside"], "text-variable-anchor":["left","right","top","bottom"], "text-radial-offset":1.3, ...letters},
        paint,
      }, PIN_LABEL);
    }
    if (features.length && map.getLayersOrder().at(-1) !== PIN_LABEL) {
      map.moveLayer(BESIDE);
      map.moveLayer(PIN_LABEL);
    }
  }
  return {
    show(longitude: number, latitude: number) {
      const {name, beside, again} = pinNames(longitude, latitude, namesNear(map, longitude, latitude));
      const point = (lon: number, lat: number, properties: GeoJSON.GeoJsonProperties) =>
        ({type:"Feature" as const, geometry:{type:"Point" as const, coordinates:[lon, lat]}, properties});
      const taken = new Set<string>();
      draw([point(longitude, latitude, {room:"pin-room", name}),
        ...beside ? [point(beside.longitude, beside.latitude, {beside:beside.city})] : [],
        ...again(map.getZoom()).flatMap(label => {
          // Neighbouring tiles repeat a name.
          const key = label.longitude.toFixed(3) + "/" + label.latitude.toFixed(3);
          if (taken.has(key)) return [];
          taken.add(key);
          return [point(label.longitude, label.latitude, {room:"name-room", name:""})];
        })]);
    },
    hide() { if (drawn) draw([]); },
  };
}
