import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

import { GLOBE_IMAGE_SCALE, globeRadiusPx, readableKm, RING_PX, RING_TO_RADIUS, zoomForLimb } from "./geometry";

const css = readFileSync(new URL("./stage.module.css", import.meta.url), "utf8");

test("the cold start globe: 353 px on a desktop, 229 px on a phone", () => {
  expect(globeRadiusPx(RING_PX.desktop)).toBeCloseTo(352.7, 1);
  expect(globeRadiusPx(RING_PX.phone)).toBeCloseTo(229.2, 1);
});

test("the stylesheet uses the same ratio and image scale", () => {
  expect(css).toContain(`/ ${RING_TO_RADIUS.toFixed(5)})`);
  expect(css).toContain(`* ${GLOBE_IMAGE_SCALE})`);
  expect(css).toContain(`* ${GLOBE_IMAGE_SCALE / 2})`);
});

test("the map's zoom gives its globe the placeholder's outline, whatever the latitude", () => {
  for (const [limb, focal] of [[247, 1350], [172, 1266], [440, 1620]] as const) {
    for (const latitude of [0, 20, 51.5, -40]) {
      const sphere = 512 * 2 ** zoomForLimb(limb, focal, latitude) / (2 * Math.PI * Math.cos(latitude * Math.PI / 180));
      // The camera is one focal length above the surface; its sight line touches the sphere at the outline.
      expect(focal * sphere / Math.sqrt((focal + sphere) ** 2 - sphere ** 2)).toBeCloseTo(limb, 6);
    }
  }
});

test("a radius reads as a round number", () => {
  expect([1, 1.4, 87.6, 99.7, 150, 222, 899.6, 996, 2516.4, 3000].map(readableKm))
    .toEqual(["1", "1", "88", "100", "150", "220", "900", "1,000", "2,500", "3,000"]);
});
