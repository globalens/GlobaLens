import { expect, test } from "vitest";
import { ANSWER_MS, swell } from "./settle-moment";

test("the light rises once and comes back to rest, well under three flashes a second", () => {
  const values = Array.from({length:121}, (_, i) => swell(i * ANSWER_MS / 120));
  expect([values[0], values[60], values[120]]).toEqual([0, 1, 0]);
  const turns = values.filter((value, i) => i > 0 && i < 120 && value > (values[i - 1] ?? 0) && value >= (values[i + 1] ?? 0));
  expect(turns).toHaveLength(1);
  expect(ANSWER_MS).toBeGreaterThan(1000 / 3);
  // No step is a jump: at 60 frames a second the light changes by less than a twentieth.
  for (let t = 0; t < ANSWER_MS; t += 16) expect(Math.abs(swell(t + 16) - swell(t))).toBeLessThan(0.05);
});
