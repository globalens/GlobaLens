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

type Integers = Int16Array | Uint8Array | Int32Array | Uint32Array;
export function integers<T extends Integers>(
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

export function readTable(bytes: Uint8Array, schema: string): Table {
  const table = tableFromIPC(bytes);
  const metadata = table.schema.metadata;
  if (metadata?.get("gl.schema") !== schema || metadata.get("gl.langs") !== "1") {
    throw new Error(`Incompatible ${schema} shard or language table`);
  }
  return table;
}
