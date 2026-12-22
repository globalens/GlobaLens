// The lights are one MapLibre layer: a quad per place, drawn in one call (ADR-0042).
import type { CustomLayerInterface, CustomRenderMethodInput, Map as LibreMap } from "maplibre-gl";
import { LIGHT_STEPS, lightRamp } from "./light-ramp";

/** Position, unit vector, then the level and presence before and after a change. */
export const FLOATS_PER_PLACE = 9;
/** Lights outside the ring step back without going out. */
const OUTSIDE = 0.45;

const vertex = (prelude: string, define: string) => `#version 300 es
${prelude}
${define}
layout(location=0) in vec2 corner;
layout(location=1) in vec2 position;
layout(location=2) in vec3 unit;
layout(location=3) in vec4 change;
uniform vec4 u_cap;
uniform vec4 u_answer;
uniform vec4 u_ramp[${2 * LIGHT_STEPS}];
uniform vec2 u_view;
uniform float u_ratio, u_mix, u_center;
out vec2 v_offset;
flat out vec4 v_light;
flat out vec4 v_shape;
void main() {
  float level = clamp(mix(change.x, change.z, u_mix), 0.0, 1.0) * ${(LIGHT_STEPS - 1).toFixed(1)};
  float seen = mix(change.y, change.w, u_mix);
  int low = int(min(floor(level), ${(LIGHT_STEPS - 2).toFixed(1)}));
  v_light = mix(u_ramp[2 * low], u_ramp[2 * low + 2], level - float(low));
  v_shape = mix(u_ramp[2 * low + 1], u_ramp[2 * low + 3], level - float(low));
  // The same inclusive chord test as the headline list (packages/lens cap.ts).
  vec3 away = unit - u_cap.xyz;
  float strength = seen * (dot(away, away) > u_cap.w ? ${OUTSIDE} : 1.0);
  v_light.a *= strength;
  v_shape.z *= strength;
  // The lead story's light swells when the globe settles. A single report grows enough to be seen.
  if (u_answer.w > 0.0 && distance(unit, u_answer.xyz) < 1e-5) {
    v_shape.x *= 1.0 + 0.3 * u_answer.w;
    v_shape.y = mix(v_shape.y, max(1.6 * v_shape.y, 16.0), u_answer.w);
    v_shape.z = mix(v_shape.z, 0.95, u_answer.w);
    v_light.a = mix(v_light.a, 1.0, u_answer.w);
  }
  v_shape.xy *= u_ratio;
  float size = max(v_shape.x + 1.0, v_shape.y);
  v_offset = corner * size;
  // The copy of the world nearest the middle of the screen, for a flat map across the date line.
  vec4 at = projectTile(vec2(position.x + round(u_center - position.x), position.y));
  gl_Position = seen > 0.0 ? at + vec4(v_offset / u_view * at.w, 0.0, 0.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 v_offset;
flat in vec4 v_light;
flat in vec4 v_shape;
out vec4 color;
void main() {
  float distance = length(v_offset);
  float disc = v_light.a * (1.0 - smoothstep(v_shape.x - 0.6, v_shape.x + 0.6, distance));
  float reach = min(1.0, distance / v_shape.y);
  float halo = v_shape.z * pow(1.0 - reach * reach, 3.0) * (0.35 + 0.65 * exp(-9.0 * reach * reach));
  float light = 1.0 - (1.0 - disc) * (1.0 - halo);
  if (light < 0.002) discard;
  color = vec4(v_light.rgb * light, light);
}`;

const UNIFORMS = ["u_projection_matrix", "u_projection_tile_mercator_coords", "u_projection_clipping_plane",
  "u_projection_transition", "u_projection_fallback_matrix", "u_cap", "u_answer", "u_ramp", "u_view", "u_ratio", "u_mix", "u_center"] as const;
type Uniforms = Record<typeof UNIFORMS[number], WebGLUniformLocation | null>;

function link(gl: WebGL2RenderingContext, sources: readonly [number, string][]) {
  const program = gl.createProgram();
  for (const [type, source] of sources) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("The city lights have no graphics context");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  // A context lost in the middle of this reports failure too. MapLibre builds the layer again after that.
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
    throw new Error("The city lights could not be drawn: " + (gl.getProgramInfoLog(program) ?? ""));
  return program;
}

/** The size of the ground on screen, whatever the latitude: MapLibre's zoom at the equator. */
export const groundScale = (zoom: number, latitude: number) => zoom - Math.log2(Math.cos(latitude * Math.PI / 180));

export function createLightLayer(id: string, map: LibreMap, state: {
  /** The new contents of the buffer, once after each change. */
  upload(): Float32Array | null;
  cap(): readonly [number, number, number, number];
  crowd(): number;
  /** The place that answers the newspaper, and how strongly, from 0 to 1. */
  answer(): readonly [number, number, number, number];
  /** How far the last change has come, from 0 to 1. */
  progress(): number;
}): CustomLayerInterface {
  let array: WebGLVertexArrayObject | null = null;
  let places: WebGLBuffer | null = null;
  let corners: WebGLBuffer | null = null;
  let count = 0;
  let broken = false;
  // MapLibre has one projection for the globe, one for the flat map, and one for the change between them.
  const programs = new Map<string, {program: WebGLProgram; at: Uniforms}>();

  function program(gl: WebGL2RenderingContext, {variantName, vertexShaderPrelude, define}: CustomRenderMethodInput["shaderData"]) {
    let known = programs.get(variantName);
    if (!known) {
      broken = true;
      const linked = link(gl, [[gl.VERTEX_SHADER, vertex(vertexShaderPrelude, define)], [gl.FRAGMENT_SHADER, fragment]]);
      broken = false;
      known = {program:linked, at:Object.fromEntries(UNIFORMS.map(name => [name, gl.getUniformLocation(linked, name)])) as Uniforms};
      programs.set(variantName, known);
    }
    return known;
  }

  return {
    id, type:"custom", renderingMode:"2d",
    onAdd(_map, context) {
      const gl = context as WebGL2RenderingContext;
      array = gl.createVertexArray();
      corners = gl.createBuffer();
      places = gl.createBuffer();
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, places);
      let offset = 0;
      for (const [location, size] of [[1, 2], [2, 3], [3, 4]] as const) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, 4 * FLOATS_PER_PLACE, offset);
        gl.vertexAttribDivisor(location, 1);
        offset += 4 * size;
      }
      gl.bindVertexArray(null);
    },
    render(context, {shaderData, defaultProjectionData:view}) {
      const gl = context as WebGL2RenderingContext;
      const next = state.upload();
      if (next) {
        gl.bindBuffer(gl.ARRAY_BUFFER, places);
        gl.bufferData(gl.ARRAY_BUFFER, next, gl.STATIC_DRAW);
        count = next.length / FLOATS_PER_PLACE;
      }
      if (!count || broken) return;
      const {program:shader, at} = program(gl, shaderData);
      const {lng, lat} = map.getCenter();
      const progress = state.progress();
      gl.useProgram(shader);
      gl.uniformMatrix4fv(at.u_projection_matrix, false, view.mainMatrix);
      gl.uniformMatrix4fv(at.u_projection_fallback_matrix, false, view.fallbackMatrix);
      gl.uniform4fv(at.u_projection_tile_mercator_coords, view.tileMercatorCoords);
      gl.uniform4fv(at.u_projection_clipping_plane, view.clippingPlane);
      gl.uniform1f(at.u_projection_transition, view.projectionTransition);
      gl.uniform4fv(at.u_cap, state.cap());
      const answer = state.answer();
      gl.uniform4fv(at.u_answer, answer);
      gl.uniform4fv(at.u_ramp, lightRamp(groundScale(map.getZoom(), lat), state.crowd()));
      gl.uniform2f(at.u_view, gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2);
      gl.uniform1f(at.u_ratio, map.getPixelRatio());
      gl.uniform1f(at.u_mix, progress);
      gl.uniform1f(at.u_center, lng / 360 + 0.5);
      // Screen blending: overlapping lights add up towards white, and never past it. It does not
      // depend on the order, and no light can darken what is under it.
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(array);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      gl.bindVertexArray(null);
      if (progress < 1 || answer[3] > 0) map.triggerRepaint();
    },
    onRemove(_map, context) {
      const gl = context as WebGL2RenderingContext;
      for (const {program:shader} of programs.values()) gl.deleteProgram(shader);
      programs.clear();
      gl.deleteVertexArray(array);
      gl.deleteBuffer(places);
      gl.deleteBuffer(corners);
    },
  };
}
