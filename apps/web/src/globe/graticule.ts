import type { Map as LibreMap } from "maplibre-gl";

/** Match the quiet 15-degree graticule in the approved first paint. */
export function addGraticule(map: LibreMap) {
  const lines: number[][][] = [];
  for (let lon = -180; lon < 180; lon += 15) {
    lines.push(Array.from({length: 61}, (_, i) => [lon, -89.9 + i * 179.8 / 60]));
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    lines.push(Array.from({length: 121}, (_, i) => [-180 + i * 3, lat]));
  }
  map.addSource("graticule", {type:"geojson", data:{type:"MultiLineString", coordinates:lines}});
  map.addLayer({id:"graticule", type:"line", source:"graticule", maxzoom:5,
    paint: {"line-color":"#2C3742", "line-width":0.7,
      "line-opacity":["interpolate", ["linear"], ["zoom"], 0, 0.55, 3, 0.4, 5, 0]}});
}
