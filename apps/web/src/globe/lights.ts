// Binary positions and unit vectors stay on the GPU as the camera moves. Only the cap changes.
import { type Layer, LayerExtension } from "@deck.gl/core";
import { ScatterplotLayer } from "@deck.gl/layers";
import { MapLibreOverlay } from "@deck.gl/maplibre";
import { type LensCap } from "@globalens/lens/cap";
import type { StoryPoint } from "./story-point";
import type { Map as LibreMap } from "maplibre-gl";
import { type CoverageEntry, vectorsFor } from "./coverage";

const shader = {
  name: "lensCap",
  vs: `layout(std140) uniform lensCapUniforms {
    vec4 centerAndChord;
    float language;
  } lensCap;`,
  uniformTypes: { centerAndChord: "vec4<f32>", language: "f32" },
} as const;

type LensUniforms = { centerAndChord: number[]; language: number };
type LightProps = { readLens: () => LensUniforms; beforeId: string };

class LensLights extends LayerExtension {
  static override extensionName = "LensLights";

  override initializeState(this: Layer) {
    this.getAttributeManager()?.addInstanced({ unitVector: { size: 3, noAlloc: true }, pointLanguage: { size: 1, noAlloc: true } });
  }

  override getShaders() {
    return {
      modules: [shader],
      inject: {
        "vs:#decl": "in vec3 unitVector; in float pointLanguage;",
        "vs:DECKGL_FILTER_COLOR": `
          vec3 d = unitVector - lensCap.centerAndChord.xyz;
          if (dot(d, d) > lensCap.centerAndChord.w) color.a *= 0.22;
        `,
        // Same horizon rejection as the measured interleaved spike, for drawing and picking.
        "vs:DECKGL_FILTER_GL_POSITION": `
          if (lensCap.language >= 0.0 && pointLanguage != lensCap.language) {
            position = vec4(2.0, 2.0, 2.0, 1.0);
          } else if (project.projectionMode == PROJECTION_MODE_GLOBE) {
            vec3 surface = project_globe_(vec3(geometry.worldPosition.xy, 0.0));
            if (dot(surface, project.cameraPosition) < GLOBE_RADIUS * GLOBE_RADIUS)
              position = vec4(2.0, 2.0, 2.0, 1.0);
          }
        `,
      },
    };
  }

  override draw(this: Layer) {
    const {readLens} = this.props as unknown as LightProps;
    this.setShaderModuleProps({lensCap: readLens()});
  }
}

const extensions = [new LensLights()];
function buffers(entry: CoverageEntry) {
  const vectors = vectorsFor(entry);
  const length = vectors.length / 3;
  const positions = new Float32Array(2 * length);
  const degrees = 180 / Math.PI;
  for (let row = 0; row < length; row++) {
    const x = vectors[3 * row] as number;
    const y = vectors[3 * row + 1] as number;
    const z = vectors[3 * row + 2] as number;
    positions[2 * row] = Math.atan2(y, x) * degrees;
    positions[2 * row + 1] = Math.atan2(z, Math.hypot(x, y)) * degrees;
  }
  return { length, attributes: { getPosition: {value: positions, size: 2}, unitVector: { value: vectors, size: 3 },
    pointLanguage: { value: Float32Array.from(entry.data.points.lang), size: 1 } } };
}

export function createLights(map: LibreMap) {
  const overlay = new MapLibreOverlay({ interleaved: true, layers: [] });
  map.addControl(overlay);
  // While sources are changing, MapLibreOverlay defers insertion of its interleaved
  // group. Without another style event it then draws after the map (over the labels).
  let pendingLayers: Layer[] | null = null;
  function installLayers() {
    if (pendingLayers) overlay.setProps({layers:pendingLayers});
    pendingLayers = null;
  }
  const cache = new WeakMap<CoverageEntry["data"], ReturnType<typeof buffers>>();
  let lookup = new Map<string, CoverageEntry>();
  let indexed: readonly CoverageEntry[] | undefined;
  let uniforms: LensUniforms = {centerAndChord:[0,0,0,0], language:-1};
  const readLens = () => uniforms;
  return {
    pick(x: number, y: number, radius: number): StoryPoint | null {
      const hit = overlay.pickObject({x, y, radius});
      const entry = hit?.layer && lookup.get(hit.layer.id);
      return entry && hit && hit.index >= 0 && hit.index < entry.ref.rows ? {entry, row:hit.index} : null;
    },
    draw(entries: readonly CoverageEntry[], cap: LensCap, language: number | null) {
      // MapLibre redraws the interleaved layers with its camera. They all see the same
      // new uniforms without reconstructing and diffing every point layer during a drag.
      uniforms = {centerAndChord:[...cap.center,cap.chordSquared], language:language ?? -1};
      if (indexed === entries) { map.triggerRepaint(); return; }
      lookup = new Map(entries.map(entry => ["city-" + entry.ref.key, entry]));
      indexed = entries;
      const layers = entries.filter(entry => entry.ref.rows > 0).map(entry => {
        let data = cache.get(entry.data);
        if (!data) {
          data = buffers(entry);
          cache.set(entry.data, data);
        }
        return new ScatterplotLayer<unknown, LightProps>({
          id: "city-" + entry.ref.key, data, extensions, readLens, beforeId:"graticule",
          getRadius: 1.3, radiusUnits: "pixels", getFillColor: [255, 199, 120, 190],
          pickable: true, billboard: false,
          parameters: {
            blend: true, blendColorSrcFactor: "src-alpha", blendColorDstFactor: "one-minus-src-alpha",
            depthCompare: "always", depthWriteEnabled: false,
          },
        });
      });
      map.off("idle", installLayers);
      pendingLayers = layers;
      if (map.isStyleLoaded()) installLayers();
      else map.once("idle", installLayers);
    },
    destroy() { map.off("idle", installLayers); map.removeControl(overlay); },
  };
}
