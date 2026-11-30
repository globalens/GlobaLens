// #16 writes two consecutive Arrow IPC streams: city points, then grouped area counts.
// Each buffer is compressed separately. HTTP decompression cannot decode these buffers.
import { CompressionType, setCompressionCodec, tableFromIPC, Type, type Table } from "@uwdata/flechette";
import { decompress } from "fzstd";

setCompressionCodec(CompressionType.ZSTD, {
  decode(bytes, length) {
    const raw = decompress(bytes);
    if (raw.length !== length) throw new Error("Incorrect zstd buffer length");
    return raw;
  },
  encode() {
    throw new Error("The Lens only reads Arrow data");
  },
});

type Segment = readonly [offset: number, length: number];

export interface PointShardRef {
  bytes: number;
  rows: number;
  segments: { points: Segment; areas: Segment };
}

type Integers = Int16Array | Uint8Array | Int32Array | Uint32Array;
function integers<T extends Integers>(
  table: Table, name: string, ArrayType: { new(length: number): T },
): T {
  const col = table.getChild(name);
  if (!col || col.type.typeId !== Type.Int || !Object.is(col.type.values, ArrayType) || col.nullCount) {
    throw new Error(`Invalid integer column ${name}`);
  }
  // PyArrow represents an empty table by a schema and no record batches.
  if (table.numRows === 0 && col.length === 0) return new ArrayType(0);
  const values: unknown = col.toArray();
  if (!(values instanceof ArrayType) || values.length !== table.numRows) {
    throw new Error(`Invalid integer values in ${name}`);
  }
  return values;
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

function readTable(bytes: Uint8Array, [offset, length]: Segment, schema: string): Table {
  const table = tableFromIPC(bytes.subarray(offset, offset + length));
  const metadata = table.schema.metadata;
  if (metadata?.get("gl.schema") !== schema || metadata.get("gl.langs") !== "1") {
    throw new Error(`Incompatible ${schema} shard or language table`);
  }
  return table;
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

  const p = readTable(bytes, pointSegment, "points/1");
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

  const a = readTable(bytes, areaSegment, "areas/1");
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
