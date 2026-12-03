import { expect, test } from "vitest";
import { createLensCap, containsRow } from "./cap";
import { selectPointRows, findSelectedRow } from "./selection";

test("selection agrees with the scalar cap, ordered cell priority and last matching identity", () => {
  let state = 512478;
  const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 2 ** 32; };
  for (let trial = 0; trial < 120; trial++) {
    const n = Math.floor(random() * 240);
    const vectors = new Float32Array(3 * n);
    const iv = new Uint32Array(n), key = new Uint32Array(n), lang = new Uint8Array(n), cell = new Uint8Array(n);
    for (let row = 0; row < n; row++) {
      const lon = random() * Math.PI * 2, z = 2 * random() - 1, r = Math.sqrt(1 - z * z);
      vectors.set([r * Math.cos(lon), r * Math.sin(lon), z], 3 * row);
      iv[row] = 0xfffffff0 + Math.floor(random() * 10); key[row] = Math.floor(random() * 15);
      lang[row] = Math.floor(random() * 4); cell[row] = Math.floor(random() * 122);
    }
    const cap = createLensCap(trial % 3 === 0 ? 179.99 : random() * 360 - 180, trial % 4 === 0 ? 90 : trial % 4 === 1 ? -90 : random() * 180 - 90,
      trial % 5 === 0 ? Math.PI : trial % 5 === 1 ? 0 : random() * .9);
    const language = trial % 3 ? null : Math.floor(random() * 4);
    const result = selectPointRows({ vectors, iv, cell, lang }, cap, language);
    const local = { ...cap, chordSquared: Math.min(cap.chordSquared / 9, 4 * Math.sin(75 / (2 * 6371)) ** 2) };
    const nearby = { ...cap, chordSquared: Math.min(cap.chordSquared / 2, 4 * Math.sin(450 / (2 * 6371)) ** 2) };
    const hits = new Map<string, number>(), cells = new Map<number, { best: number; latest: number }>();
    for (let row = 0; row < n; row++) {
      let expected = 0;
      if ((language === null || lang[row] === language) && containsRow(cap, vectors, row)) {
        expected = containsRow(local, vectors, row) ? 1 : containsRow(nearby, vectors, row) ? 2 : 3;
        hits.set(iv[row] + "/" + key[row], row);
        const id = cell[row] as number, prev = cells.get(id);
        cells.set(id, { best: Math.min(prev?.best ?? 3, expected), latest: Math.max(prev?.latest ?? 0, iv[row] as number) });
      }
      expect(result.bands[row]).toBe(expected);
    }
    expect([...result.cells]).toEqual([...cells.keys()].sort((a, b) => {
      const x = cells.get(a) as { best: number; latest: number }, y = cells.get(b) as typeof x;
      return x.best - y.best || y.latest - x.latest || a - b;
    }));
    for (let row = 0; row < n; row++)
      expect(findSelectedRow(iv, key, result.bands, iv[row] as number, key[row] as number)).toBe(hits.get(iv[row] + "/" + key[row]) ?? -1);
  }
});

test("zero distance includes an exact centre and high unsigned identities keep their full precision", () => {
  const vectors = Float32Array.of(1, 0, 0, 1, 0, 0, -1, 0, 0);
  const iv = Uint32Array.of(0xffffffff, 0xffffffff, 0xffffffff), key = Uint32Array.of(0xfffffffd, 0xfffffffe, 0xfffffffe);
  const result = selectPointRows({ vectors, iv, lang: Uint8Array.of(1, 1, 1), cell: Uint8Array.of(0, 121, 121) }, createLensCap(0, 0, 0), null);
  expect([...result.bands]).toEqual([1, 1, 0]);
  expect(findSelectedRow(iv, key, result.bands, 0xffffffff, 0xfffffffe)).toBe(1);
});

test("the inner, nearby, and outer boundaries include the row exactly on their chord", () => {
  const vectors = Float32Array.of(Math.cos(.005), Math.sin(.005), 0);
  const dx = (vectors[0] as number) - 1;
  const chord = dx * dx + (vectors[1] as number) ** 2;
  const columns = { vectors, iv: Uint32Array.of(1), lang: Uint8Array.of(0), cell: Uint8Array.of(12) };
  const center = createLensCap(0, 0, 0).center;
  for (const [scale, inner, outer] of [[9, 1, 2], [2, 2, 3], [1, 3, 0]] as const) {
    const chordSquared = chord * scale;
    expect(selectPointRows(columns, { center, chordSquared }, null).bands[0]).toBe(inner);
    expect(selectPointRows(columns, { center, chordSquared: chordSquared * (1 - 1e-10) }, null).bands[0]).toBe(outer);
  }
});
