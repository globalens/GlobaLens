import { Type, type Table } from "@uwdata/flechette";
import { integers, readTable } from "./arrow-table";

type Segment = readonly [offset: number, length: number];

export interface PointShardRef {
  bytes: number;
  rows: number;
  segments: { points: Segment; areas: Segment };
}

function codes(table: Table): string[] {
  const col = table.getChild("code");
  if (!col || col.type.typeId !== Type.Dictionary || col.type.dictionary.typeId !== Type.Utf8 ||
      col.type.indices.values !== Int32Array || col.nullCount) {
    throw new Error("Invalid area code dictionary");
  }
  const values: unknown = col.toArray();
  if (!Array.isArray(values) || values.length !== table.numRows ||
      !values.every((code): code is string => typeof code === "string")) {
    throw new Error("Invalid area codes");
  }
  return values;
}

/** Decode one immutable point object using its v1 pass or hourly manifest reference.
 * Coordinates stay in producer int16 form until the globe normalizes them for the CPU and GPU.
 * The area result contains aggregate counts and has no coordinate columns. */
export function decodePointShard(bytes: Uint8Array, ref: PointShardRef) {
  const { points: pointSegment, areas: areaSegment } = ref.segments;
  if (ref.bytes !== bytes.length || !Number.isSafeInteger(ref.rows) || ref.rows < 0 ||
      pointSegment[0] !== 0 || !Number.isSafeInteger(pointSegment[1]) || pointSegment[1] <= 0 ||
      areaSegment[0] !== pointSegment[1] || !Number.isSafeInteger(areaSegment[1]) ||
      areaSegment[1] <= 0 || areaSegment[1] !== bytes.length - areaSegment[0]) {
    throw new Error("Point shard size or segments disagree with the manifest");
  }

  const p = readTable(bytes.subarray(0, pointSegment[1]), "points/1");
  if (p.numRows !== ref.rows) throw new Error("Point row count disagrees with the manifest");
  const points = {
    x: integers(p, "x", Int16Array),
    y: integers(p, "y", Int16Array),
    z: integers(p, "z", Int16Array),
    prec: integers(p, "prec", Uint8Array),
    cell: integers(p, "cell", Uint8Array),
    lang: integers(p, "lang", Uint8Array),
    outlet: integers(p, "outlet", Uint32Array),
    t: integers(p, "t", Int32Array),
    iv: integers(p, "iv", Uint32Array),
    key: integers(p, "key", Uint32Array),
  };
  if (points.prec.some(kind => kind !== 3 && kind !== 4) || points.cell.some(cell => cell > 121)) {
    throw new Error("Invalid city precision or base cell in point data");
  }

  const a = readTable(bytes.subarray(areaSegment[0]), "areas/1");
  const areas = {
    kind: integers(a, "kind", Uint8Array),
    code: codes(a),
    lang: integers(a, "lang", Uint8Array),
    n: integers(a, "n", Uint32Array),
  };
  if (areas.kind.some(kind => kind !== 0 && kind !== 1 && kind !== 2 && kind !== 5) ||
      areas.n.some(count => count === 0)) {
    throw new Error("Invalid area kind or count");
  }
  return { points, areas };
}

export type DecodedPointShard = ReturnType<typeof decodePointShard>;
