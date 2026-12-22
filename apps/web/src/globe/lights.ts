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
    float fade;
  } lensCap;`,
  uniformTypes: { centerAndChord: "vec4<f32>", language: "f32", fade: "f32" },
} as const;

type LensUniforms = { centerAndChord: number[]; language: number; fade: number };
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
          color.a *= lensCap.fade;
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

/** One published window dissolves into the next. The points they share never dim. */
export const CROSSFADE_MS = 650;
type Shown = {entry: CoverageEntry; from: number; to: number; since: number};
const fadeAt = ({from, to, since}: Shown, now: number) => {
  const t = Math.min(1, Math.max(0, (now - since) / CROSSFADE_MS));
  return from + (to - from) * t * t * (3 - 2 * t);
};

export function createLights(map: LibreMap, still: () => boolean = () => false) {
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
  const shown = new Map<string, Shown>();
  let indexed: readonly CoverageEntry[] | undefined;
  let lens = {centerAndChord:[0,0,0,0], language:-1};
  let frame = 0;

  function install() {
    const layers = [...shown].map(([id, light]) => {
      const {entry} = light;
      let data = cache.get(entry.data);
      if (!data) {
        data = buffers(entry);
        cache.set(entry.data, data);
      }
      return new ScatterplotLayer<unknown, LightProps>({
        id, data, extensions, beforeId:"graticule",
        readLens: () => ({...lens, fade:fadeAt(light, performance.now())}),
        getRadius: 1.3, radiusUnits: "pixels", getFillColor: [255, 199, 120, 190],
        pickable: light.to === 1, billboard: false,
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
  }

  function fade() {
    frame = 0;
    const now = performance.now();
    let busy = false, left = false;
    for (const [id, light] of shown) {
      if (now - light.since < CROSSFADE_MS) busy = true;
      else if (light.to === 0) { shown.delete(id); left = true; }
    }
    if (left) install();
    if (busy || left) map.triggerRepaint();
    if (busy) frame = requestAnimationFrame(fade);
  }

  return {
    pick(x: number, y: number, radius: number): StoryPoint | null {
      const hit = overlay.pickObject({x, y, radius});
      const entry = hit?.layer && shown.get(hit.layer.id)?.entry;
      return entry && hit && hit.index >= 0 && hit.index < entry.ref.rows ? {entry, row:hit.index} : null;
    },
    draw(entries: readonly CoverageEntry[], cap: LensCap, language: number | null) {
      // MapLibre redraws the interleaved layers with its camera. They all see the same
      // new uniforms without reconstructing and diffing every point layer during a drag.
      lens = {centerAndChord:[...cap.center,cap.chordSquared], language:language ?? -1};
      if (indexed === entries) { map.triggerRepaint(); return; }
      indexed = entries;
      const now = performance.now(), since = still() ? -Infinity : now;
      const next = new Map(entries.filter(entry => entry.ref.rows > 0).map(entry => ["city-" + entry.ref.key, entry]));
      for (const [id, light] of shown) {
        if (!next.has(id) && light.to === 1) shown.set(id, {...light, from:fadeAt(light, now), to:0, since});
      }
      for (const [id, entry] of next) {
        const light = shown.get(id);
        if (light?.to === 1) light.entry = entry;
        else shown.set(id, {entry, from:light ? fadeAt(light, now) : 0, to:1, since});
      }
      install();
      if (!frame) fade();
    },
    destroy() { if (frame) cancelAnimationFrame(frame); map.off("idle", installLayers); map.removeControl(overlay); },
  };
}
