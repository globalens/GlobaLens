import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ATTENTION, crowding, LIGHT_STEPS, LIGHT_STRIDE, lightAt, lightLevel, lightRamp } from "./light-ramp";

const counts = [0, 1, 2, 3, 5, 9, 19, 60, 129, 1000, 5395, 10302];

test("more reports never look smaller or dimmer, at any distance", () => {
  for (const crowd of [0, 0.5, 1]) for (const most of [1, 40, 10302]) for (let scale = -1; scale <= 17; scale += 0.25) {
    let last = lightAt(0, scale, crowd);
    for (const count of counts.filter(count => count <= most)) {
      const light = lightAt(lightLevel(count, most), scale, crowd);
      for (const part of ["alpha", "core", "halo", "glow"] as const) expect(light[part]).toBeGreaterThanOrEqual(last[part]);
      light.color.forEach((value, i) => { expect(value).toBeGreaterThanOrEqual((last.color[i] ?? 0) - 1e-9); });
      last = light;
    }
  }
});

test("the table the shader reads rises in every column", () => {
  for (const crowd of [0, 1]) for (const scale of [0, 1.6, 3, 6, 12]) {
    const ramp = lightRamp(scale, crowd);
    for (let i = LIGHT_STRIDE; i < LIGHT_STEPS * LIGHT_STRIDE; i++)
      expect(ramp[i]).toBeGreaterThanOrEqual((ramp[i - LIGHT_STRIDE] ?? 0) - 1e-6);
  }
});

test("the brightest place is the most covered one, and a quiet window has no false capital", () => {
  expect(lightLevel(10302, 10302)).toBe(1);
  expect(lightLevel(0, 10302)).toBe(0);
  expect(lightLevel(2, 2)).toBeLessThan(0.4);
});

test("a single report is a clear dot in a quiet window and a faint speck in a crowded one", () => {
  const far = 1.6;
  expect(lightAt(lightLevel(1, 1), far, crowding(3)).alpha).toBeGreaterThan(0.8);
  expect(lightAt(lightLevel(1, 10302), far, crowding(17_708)).alpha).toBeLessThan(0.35);
  expect([crowding(0), crowding(100), crowding(1000), crowding(10_000), crowding(300_000)]).toEqual([0, 0, 0.5, 1, 1]);
});

test("the ramp uses the design system's attention colours", () => {
  const tokens = readFileSync(new URL("../../../../packages/ui/src/tokens.css", import.meta.url), "utf8");
  ATTENTION.forEach((hex, i) => { expect(tokens).toContain(`--color-att-${i + 1}: ${hex};`); });
});
