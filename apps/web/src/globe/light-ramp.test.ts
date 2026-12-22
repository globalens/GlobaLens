import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ATTENTION, clarity, LIGHT_STEPS, LIGHT_STRIDE, lightAt, lightLevel, lightRamp } from "./light-ramp";

const counts = [0, 1, 2, 3, 5, 9, 19, 60, 129, 1000, 5395, 10302];

test("among places with the same room, more reports never look smaller or dimmer", () => {
  for (let clear = 0; clear <= 1; clear += 0.125) for (const most of [1, 40, 10302]) {
    let last = lightAt(0, clear);
    for (const count of counts.filter(count => count <= most)) {
      const light = lightAt(lightLevel(count, most), clear);
      for (const part of ["alpha", "core", "halo", "glow"] as const) expect(light[part]).toBeGreaterThanOrEqual(last[part]);
      light.color.forEach((value, i) => { expect(value).toBeGreaterThanOrEqual((last.color[i] ?? 0) - 1e-9); });
      last = light;
    }
  }
});

test("both tables the shader reads rise in every column", () => {
  const ramp = lightRamp(), table = LIGHT_STEPS * LIGHT_STRIDE;
  expect(ramp).toHaveLength(2 * table);
  for (const start of [0, table]) for (let i = start + LIGHT_STRIDE; i < start + table; i++)
    expect(ramp[i]).toBeGreaterThanOrEqual((ramp[i - LIGHT_STRIDE] ?? 0) - 1e-6);
});

test("the brightest place is the most covered one, and a quiet window has no false capital", () => {
  expect(lightLevel(10302, 10302)).toBe(1);
  expect(lightLevel(0, 10302)).toBe(0);
  expect(lightLevel(2, 2)).toBeLessThan(0.4);
});

test("a single report is a clear dot where it has room and a faint speck where places crowd", () => {
  const one = lightLevel(1, 10302);
  expect(lightAt(one, 1).alpha).toBeGreaterThan(0.9);
  expect(lightAt(one, 1).core).toBeGreaterThanOrEqual(1.5);
  expect(lightAt(one, 0).alpha).toBeLessThan(0.35);
});

test("a place gets clearer as the map comes closer", () => {
  const near = [1.6, 3, 5, 8].map(scale => clarity(0.002, scale));
  expect(near[0]).toBe(0);
  expect(near.at(-1)).toBe(1);
  near.reduce((far, close) => { expect(close).toBeGreaterThanOrEqual(far); return close; });
  // Nothing within 450 km, in the opening view.
  expect(clarity(0.07, 1.6)).toBe(1);
});

test("the ramp uses the design system's attention colours", () => {
  const tokens = readFileSync(new URL("../../../../packages/ui/src/tokens.css", import.meta.url), "utf8");
  ATTENTION.forEach((hex, i) => { expect(tokens).toContain(`--color-att-${i + 1}: ${hex};`); });
});
