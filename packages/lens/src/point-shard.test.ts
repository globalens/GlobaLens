/// <reference types="node" />
import { readFileSync } from "node:fs";
import { tableFromArrays, tableFromIPC, tableToIPC } from "@uwdata/flechette";
import { expect, test } from "vitest";
import { decodePointShard, type PointShardRef } from "@globalens/lens/point-shard";

// Producer goldens from #16's worker.shards.point_shard, including schema-only IPC streams.
const dir = new URL("../tests/fixtures/", import.meta.url);
const wire = (name: string) => new Uint8Array(readFileSync(new URL(name, dir)));
// Editable copies let each fault test perturb a single manifest value.
type TestRef = Pick<PointShardRef, "bytes" | "rows"> & {
  segments: { points: [number, number]; areas: [number, number] };
};
const cases = JSON.parse(readFileSync(new URL("point-shards.json", dir), "utf-8")) as Record<
  "mixed" | "empty", { ref: TestRef; points: object[]; areas: object[] }
>;

test.each(["mixed", "empty"] as const)("matches both PyArrow tables for %s input", (id) => {
  const expected = cases[id];
  const decoded = decodePointShard(wire(id + ".arrow"), expected.ref);
  expect(decoded.points.x).toBeInstanceOf(Int16Array);
  expect(decoded.points.y).toBeInstanceOf(Int16Array);
  expect(decoded.points.z).toBeInstanceOf(Int16Array);
  expect(decoded.points.key).toBeInstanceOf(Uint32Array);
  for (const name of ["points", "areas"] as const) {
    const columns = Object.entries(decoded[name]);
    for (const [, values] of columns) expect(values).toHaveLength(expected[name].length);
    const rows = expected[name].map((_, i) =>
      Object.fromEntries(columns.map(([key, values]) => [key, values[i]]))
    );
    expect(rows).toEqual(expected[name]);
  }
});

test("reads a shard passed as a subarray of a larger transport buffer", () => {
  const bytes = wire("mixed.arrow");
  const storage = new Uint8Array(bytes.length + 32);
  storage.set(bytes, 3);
  expect(decodePointShard(storage.subarray(3, 3 + bytes.length), cases.mixed.ref).points.x)
    .toEqual(decodePointShard(bytes, cases.mixed.ref).points.x);
});

test.each(["size", "negative", "overlap", "gap", "end", "row count"] as const)(
  "rejects inconsistent manifest %s", (fault) => {
    const bytes = wire("mixed.arrow");
    const ref = structuredClone(cases.mixed.ref);
    if (fault === "size") ref.bytes++;
    if (fault === "row count") ref.rows++;
    if (fault === "negative") ref.segments.points[0] = -1;
    if (fault === "overlap") ref.segments.areas[0]--;
    if (fault === "gap") ref.segments.areas[0]++;
    if (fault === "end") ref.segments.areas[1]--;
    expect(() => decodePointShard(bytes, ref)).toThrow();
  },
);

test.each([["points/1", "points/2"], ["areas/1", "areas/9"], ["gl.langs", "xx.langs"]] as const)(
  "rejects an incompatible %s schema", (before, after) => {
    const bytes = wire("mixed.arrow");
    // Every replacement is the same length so only the version marker changes.
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const offset = buffer.indexOf(before);
    expect(offset).toBeGreaterThan(0);
    buffer.write(after, offset);
    expect(() => decodePointShard(bytes, cases.mixed.ref)).toThrow();
  },
);

test("rejects truncated Arrow data even if the reference was truncated with it", () => {
  const bytes = wire("mixed.arrow");
  const ref = structuredClone(cases.mixed.ref);
  ref.bytes -= 32;
  ref.segments.areas[1] -= 32;
  expect(() => decodePointShard(bytes.subarray(0, ref.bytes), ref)).toThrow();
});

test.each(["unsigned coordinate", "country point", "invalid cell"] as const)(
  "rejects %s values despite valid schema version markers", (fault) => {
    const bytes = wire("mixed.arrow");
    const { ref } = cases.mixed;
    const original = tableFromIPC(bytes.subarray(0, ref.segments.points[1]));
    const columns = decodePointShard(bytes, ref).points;
    if (fault === "country point") columns.prec[0] = 1;
    if (fault === "invalid cell") columns.cell[0] = 122;
    const table = tableFromArrays(fault === "unsigned coordinate"
      ? { ...columns, x: Uint16Array.from(columns.x) } : columns);
    table.schema.metadata = original.schema.metadata ?? null;
    const encoded = tableToIPC(table, { format: "stream" });
    if (!encoded) throw new Error("Missing mutated test table");
    const [areaStart, areaLength] = ref.segments.areas;
    const bad = new Uint8Array(encoded.length + areaLength);
    bad.set(encoded);
    bad.set(bytes.subarray(areaStart), encoded.length);
    expect(() => decodePointShard(bad, {
      bytes: bad.length, rows: ref.rows,
      segments: { points: [0, encoded.length], areas: [encoded.length, areaLength] },
    })).toThrow(fault === "unsigned coordinate" ? "Invalid integer column x" : "Invalid city precision");
  },
);


test.each(["kind", "n"] as const)("rejects an invalid area %s", (name) => {
  const bytes = wire("mixed.arrow");
  const { ref } = cases.mixed;
  const [areaStart] = ref.segments.areas;
  const original = tableFromIPC(bytes.subarray(areaStart));
  const values = original.getChild(name)?.toArray();
  if (!(values instanceof Uint8Array || values instanceof Uint32Array)) {
    throw new Error("Invalid source for area fault test");
  }
  values[0] = name === "kind" ? 4 : 0;
  const encoded = tableToIPC(original, { format: "stream" });
  if (!encoded) throw new Error("Missing mutated area table");
  const bad = new Uint8Array(areaStart + encoded.length);
  bad.set(bytes.subarray(0, areaStart));
  bad.set(encoded, areaStart);
  expect(() => decodePointShard(bad, {
    bytes: bad.length, rows: ref.rows,
    segments: { points: ref.segments.points, areas: [areaStart, encoded.length] },
  })).toThrow("Invalid area kind or count");
});
