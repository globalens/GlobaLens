import type {GeoJSONSource, Map as LibreMap} from "maplibre-gl";
import {distanceKm, foldPlace, NEARBY_KM, nearbyCity} from "./places";

/** The pin's name and the room the pin takes, in the map's own labelling (the drawing is the marker's). */
export const PIN_LABEL = "pin-label";
/** From here on the map shows districts, and a city's name belongs to its middle only. */
const CLOSE_ZOOM = 7, CLOSE_KM = 10;
/** A town the site's own list leaves out goes by the name the map has for this very spot. */
const SAME_SPOT_KM = 2;
/** Where the map's own names come from: the source, and its layer of places. */
const NAMES = [["protomaps", "places"], ["openmaptiles", "place"], ["country-names", undefined]] as const;

interface MapName {name: string; longitude: number; latitude: number; km: number}

/** What to write at the light, seen from afar and from close by, and which of the map's names say the same. */
export function pinNames(longitude: number, latitude: number, near: readonly MapName[]) {
  const far = nearbyCity(longitude, latitude)?.city ?? "";
  const spot = near.filter(label => label.km <= SAME_SPOT_KM).sort((a, b) => a.km - b.km)[0]?.name ?? "";
  const close = nearbyCity(longitude, latitude, CLOSE_KM)?.city ?? spot;
  // The map says "New York" where the list says "New York City".
  const [whole, detail] = [foldPlace(far || close), foldPlace(close)];
  const same = (name: string, shown: string) => !!shown && (shown === name || shown.startsWith(name + " "));
  return {far:far || close, close,
    again: (zoom: number) => near.filter(label => same(foldPlace(label.name), zoom < CLOSE_ZOOM ? whole : detail))};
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
        id:PIN_LABEL, source:PIN_LABEL, type:"symbol",
        layout:{
          "icon-image":["get","room"], "icon-anchor":["match", ["get","room"], "pin-room", "bottom", "center"],
          "icon-allow-overlap":true, "text-allow-overlap":true,
          "text-field":["step", ["zoom"], ["get","far"], CLOSE_ZOOM, ["get","close"]],
          "text-font":["Arial","Helvetica Neue","sans-serif"], "text-anchor":"top", "text-offset":[0, 0.8],
          "text-size":["interpolate", ["linear"], ["zoom"], 1, 13, 11, 15], "text-max-width":12, "text-padding":4,
        },
        paint:{"text-color":"#fff9e9", "text-halo-color":"#0a1015", "text-halo-width":3.2},
      });
    }
    if (features.length && map.getLayersOrder().at(-1) !== PIN_LABEL) map.moveLayer(PIN_LABEL);
  }
  return {
    show(longitude: number, latitude: number) {
      const {far, close, again} = pinNames(longitude, latitude, namesNear(map, longitude, latitude));
      const point = (lon: number, lat: number, properties: GeoJSON.GeoJsonProperties) =>
        ({type:"Feature" as const, geometry:{type:"Point" as const, coordinates:[lon, lat]}, properties});
      const taken = new Set<string>();
      draw([point(longitude, latitude, {room:"pin-room", far, close}),
        ...again(map.getZoom()).flatMap(label => {
          // Neighbouring tiles repeat a name.
          const key = label.longitude.toFixed(3) + "/" + label.latitude.toFixed(3);
          if (taken.has(key)) return [];
          taken.add(key);
          return [point(label.longitude, label.latitude, {room:"name-room", far:"", close:""})];
        })]);
    },
    hide() { if (drawn) draw([]); },
  };
}
