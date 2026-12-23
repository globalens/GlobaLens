import { polygonCode, SOURCE_IDS, type GeoLayer } from "@globalens/basemap";
import type { DecodedPointShard } from "@globalens/lens/point-shard";
import type { FillLayerSpecification, Map as MapLibre, MapGeoJSONFeature } from "maplibre-gl";
import type { AreaCode } from "../lens/areas";
import { placeHeading, regionName } from "./disputed";

type Entry = { data: Pick<DecodedPointShard, "areas"> };
type Pixel = { x: number; y: number };
type Wash = { layer: GeoLayer; code: string; count: number; groups: Map<string, AreaCode> };
const layers = ["countries", "adm1"] as const;
const id = (layer: GeoLayer) => `coverage-${layer}`;
const state = (wash: Wash) => ({ source: SOURCE_IDS.geo, sourceLayer: wash.layer, id: wash.code });

const coverageOpacity = ["interpolate", ["linear"], ["zoom"],
  2, ["interpolate", ["linear"], ["number", ["feature-state","count"], 0], 0, 0, 1, 0.04, 10, 0.06, 100, 0.09, 1000, 0.13],
  7, ["interpolate", ["linear"], ["number", ["feature-state","count"], 0], 0, 0, 1, 0.015, 1000, 0.045],
  11, 0] satisfies NonNullable<FillLayerSpecification["paint"]>["fill-opacity"];

/** Squared distance between the aperture centre and a closed polygon edge in CSS pixels. */
function edgeTouches(a: Pixel, b: Pixel, x: number, y: number, radius: number): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((x-a.x)*dx + (y-a.y)*dy) / lengthSquared)) : 0;
  return (a.x + t*dx - x)**2 + (a.y + t*dy - y)**2 <= radius**2;
}

export function createWashes(map: MapLibre) {
  let active = new Map<string, Wash>();
  for (const layer of layers) {
    map.addLayer({
      id: id(layer), type: "fill", source: SOURCE_IDS.geo, "source-layer": layer,
      paint: {
        "fill-color": "#F9BE78",
        "fill-outline-color": "rgba(0,0,0,0)",
        "fill-opacity": coverageOpacity,
      },
    });
  }

  function update(entries: readonly Entry[], language: number | null = null): void {
    const next = new Map<string, Wash>();
    for (const {data:{areas}} of entries) {
      for (let i = 0; i < areas.kind.length; i++) {
        if (language !== null && areas.lang[i] !== language) continue;
        const kind = areas.kind[i], raw = areas.code[i], count = areas.n[i];
        if ((kind !== 1 && kind !== 2 && kind !== 5) || !raw || !count) continue;
        const layer = kind === 1 ? "countries" : "adm1";
        const code = polygonCode(layer, raw);
        const key = layer + "/" + code;
        const wash = next.get(key) ?? {layer, code, count:0, groups:new Map<string, AreaCode>()};
        wash.count += count;
        wash.groups.set(kind + "/" + raw, {kind, code:raw});
        next.set(key, wash);
      }
    }
    for (const [key, old] of active) {
      if (!next.has(key)) map.removeFeatureState(state(old), "count");
    }
    for (const [key, wash] of next) {
      if (active.get(key)?.count !== wash.count) map.setFeatureState(state(wash), {count:wash.count});
    }
    active = next;
  }

  const options = { layers: layers.map(id) };
  function touched(center: [number,number], radius: number, atCenter?: MapGeoJSONFeature[]): AreaCode[] {
    if (!active.size || !map.getSource(SOURCE_IDS.geo) || !(radius > 0)) return [];
    const [x, y] = center;

    const featureKey = (f: MapGeoJSONFeature) => f.sourceLayer + "/" + f.id;
    // Native point-in-polygon handles holes, projected interiors and visible world copies.
    const centerHits = atCenter ?? map.queryRenderedFeatures(center, options);
    const hits = new Set(centerHits.map(featureKey));
    const candidates = map.queryRenderedFeatures([[x-radius,y-radius],[x+radius,y+radius]],options);
    const longitude = map.getCenter().lng;
    function project(position: number[]): Pixel {
      const lng = position[0] as number;
      return map.project([lng + 360 * Math.round((longitude - lng) / 360), position[1] as number]);
    }
    for (const f of candidates) {
      const key = featureKey(f);
      if (hits.has(key) || !active.has(key)) continue;
      const g = f.geometry;
      const polygons = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      // Each returned geometry may be only a tile fragment. Keep checking until any piece touches.
      for (const polygon of polygons) {
        const boundaryHit = polygon.some(ring => {
          if (ring.length < 2) return false;
          let a = project(ring[0] as number[]);
          for (let i = 1; i < ring.length; i++) {
            const b = project(ring[i] as number[]);
            if (edgeTouches(a, b, x, y, radius)) return true;
            a = b;
          }
          return false;
        });
        if (boundaryHit) {
          hits.add(key);
          break;
        }
      }
    }
    const names = new Map<string,string>();
    for (const feature of [...centerHits, ...candidates]) {
      const name = feature.properties?.name;
      if (typeof name === "string" && name.trim()) names.set(featureKey(feature), regionName(name));
    }
    return [...hits].flatMap(key => {
      const name = names.get(key);
      const groups = [...(active.get(key)?.groups.values() ?? [])];
      return name ? groups.map(group => ({...group, name})) : groups;
    })
      .sort((a,b) => a.kind - b.kind || a.code.localeCompare(b.code));
  }
  function view(center: [number, number], radius: number) {
    if (!map.isSourceLoaded(SOURCE_IDS.geo)) return {codes: [], place: null};
    const features = map.queryRenderedFeatures(center, options);
    const names = ["adm1", "countries"].map(layer => features.find(f => f.sourceLayer === layer)?.properties?.name);
    const [region, country] = names.map(name => typeof name === "string" ? name : undefined);
    const place = placeHeading(region, country);
    return {codes: touched(center, radius, features), place};
  }
  // Transparent fills still take part in the geographic lookup for broader-area headlines.
  function showCounts(visible: boolean) {
    for (const layer of layers) map.setPaintProperty(id(layer), "fill-opacity", visible ? coverageOpacity : 0);
  }
  return { update, touched, view, showCounts };
}
