import { expect, test } from "vitest";
import { createLensCap, containsRow, type LensCap } from "./cap";
import { indexReadoutOutlets, prepareIndexedReadout, prepareReadout, type ReadoutColumns } from "./readout";

function scalar(parts: ReadoutColumns[], cap: LensCap, language: number | null) {
  let reports = 0;
  const languages = new Set<number>();
  const outlets = new Set<number>();
  for (const part of parts) {
    for (const [row, lang] of part.lang.entries()) {
      if (language !== null && lang !== language) continue;
      if (!containsRow(cap, part.vectors, row)) continue;
      reports++;
      if (lang !== 255) languages.add(lang);
      const outlet = part.outlet[row] as number;
      if (outlet !== 0xe3b0c442) outlets.add(outlet);
    }
  }
  return { reports, outlets: outlets.size, languages: languages.size };
}

test("readout agrees with independent sets across changing caps and shards", () => {
  let seed = 128319;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const domains = [0, 1, 2, 0xffffffff, 0xe3b0c442];
  const parts = [0, 21, 117, 83].map(rows => {
    const lang = new Uint8Array(rows), outlet = new Uint32Array(rows), vectors = new Float32Array(3 * rows);
    for (let row = 0; row < rows; row++) {
      const longitude = next() * 360 - 180;
      const latitude = Math.asin(next() * 2 - 1) * 180 / Math.PI;
      vectors.set(createLensCap(longitude, latitude, 0).center, 3 * row);
      lang[row] = next() < .2 ? 255 : Math.floor(next() * 4);
      outlet[row] = domains[Math.floor(next() * domains.length)] as number;
    }
    return { vectors, lang, outlet };
  });
  const read = prepareReadout(parts);
  for (let i = 0; i < 600; i++) {
    const lon = i % 7 ? next() * 360 - 180 : 179.99;
    const lat = i % 9 === 0 ? 90 : i % 9 === 1 ? -90 : next() * 180 - 90;
    const angle = i % 4 === 0 ? Math.PI : i % 4 === 1 ? 0 : next() * Math.PI;
    const cap = createLensCap(lon, lat, angle);
    const language = i % 5 < 2 ? null : i % 5 === 2 ? 255 : Math.floor(next() * 6);
    expect(read(cap, language)).toEqual(scalar(parts, cap, language));
  }
});

test("includes the rim, excludes unreported domains and languages, and keeps hash zero", () => {
  const vectors = Float32Array.of(0, 1, 0, 0, 1, 0, 0, -1, 0);
  const part = { vectors, lang: Uint8Array.of(0, 255, 1), outlet: Uint32Array.of(0, 0xe3b0c442, 0) };
  const read = prepareReadout([part]);
  const center = createLensCap(0, 0, 0).center;
  expect(read({ center, chordSquared: 2 }, null)).toEqual({ reports: 3, outlets: 1, languages: 2 });
  expect(read({ center, chordSquared: 2 }, 255)).toEqual({ reports: 1, outlets: 0, languages: 0 });
  expect(read({ center, chordSquared: 1.99999 }, null)).toEqual({ reports: 0, outlets: 0, languages: 0 });
});

test("checks row alignment at registration, including empty windows", () => {
  const cap = createLensCap(0, 0, 1);
  expect(prepareReadout([])(cap, null)).toEqual({ reports: 0, outlets: 0, languages: 0 });
  const empty = { vectors: new Float32Array(), lang: new Uint8Array(), outlet: new Uint32Array() };
  expect(() => prepareReadout([{ ...empty, lang: Uint8Array.of(0) }])).toThrow(RangeError);
  expect(() => prepareReadout([{ ...empty, outlet: Uint32Array.of(1) }])).toThrow(RangeError);
});

test("transferred outlet slots rejoin their original shards without detaching display columns", () => {
  const empty = { vectors: new Float32Array(), lang: new Uint8Array(), outlet: new Uint32Array() };
  const part = { vectors: Float32Array.of(1, 0, 0, 1, 0, 0), lang: Uint8Array.of(0, 255), outlet: Uint32Array.of(12, 0xe3b0c442) };
  const columns = [part, empty, part];
  const index = indexReadoutOutlets(columns.map(c => c.outlet));
  const moved = structuredClone(index, { transfer: index.slots.map(slot => slot.buffer) });
  expect(index.slots[0]?.byteLength).toBe(0);
  expect(part.outlet.byteLength).toBe(8);
  const read = prepareIndexedReadout(columns, moved);
  const cap = createLensCap(0, 0, 0);
  for (const language of [null, 0, 255, 1]) expect(read(cap, language)).toEqual(scalar(columns, cap, language));
  expect(() => prepareIndexedReadout([], moved)).toThrow(RangeError);
  expect(() => prepareIndexedReadout([empty, empty, empty], moved)).toThrow(RangeError);
});

test("counts more outlets than 16 bits can number", () => {
  const n = 70_000;
  const part = {
    vectors: new Float32Array(3 * n).map((_, i) => +(i % 3 === 0)),
    lang: new Uint8Array(n),
    outlet: Uint32Array.from({ length: n }, (_, i) => i),
  };
  expect(prepareReadout([part])(createLensCap(0, 0, 0), null)).toEqual({ reports: n, outlets: n, languages: 1 });
});

test("refuses a position column that is too short", () => {
  const short = { vectors: new Float32Array(3), lang: new Uint8Array(2), outlet: new Uint32Array(2) };
  expect(() => prepareReadout([short])).toThrow(RangeError);
});
