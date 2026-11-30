import { type Table } from "@uwdata/flechette";
import { integers, readTable } from "./arrow-table";

export interface CityTitle {
  iv: number;
  key: number;
  lang: number;
  t: number;
  title: string;
  url: string | null;
  outlet: string;
  hash: string;
}

function column(table: Table, name: string): unknown[] {
  const values: unknown = table.getChild(name)?.toArray();
  if (!Array.isArray(values) || values.length !== table.numRows) throw new Error(`Invalid ${name} column`);
  return values;
}

function titles(table: Table, rows: number): CityTitle[] {
  if (table.numRows !== rows) throw new Error("Title count disagrees with the manifest");
  const iv = integers(table, "iv", Uint32Array);
  const key = integers(table, "key", Uint32Array);
  const lang = integers(table, "lang", Uint8Array);
  const time = integers(table, "t", Int32Array);
  const titles = column(table, "title");
  const urls = column(table, "url");
  const outlets = column(table, "outlet");
  const hashes = column(table, "title_hash");
  return titles.map((title, i) => {
    const url = urls[i], outlet = outlets[i], hash = hashes[i];
    if (typeof title !== "string" || (url !== null && typeof url !== "string") ||
        typeof outlet !== "string" || !(hash instanceof Uint8Array) || hash.length !== 8) {
      throw new Error("Invalid display fields in title shard");
    }
    return {
      iv: iv[i] as number, key: key[i] as number, lang: lang[i] as number, t: time[i] as number,
      title, url, outlet, hash: Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join(""),
    };
  });
}

/** A cell title table has no country rows. Its (iv, key) pair joins to a point. */
export function decodeCityTitles(bytes: Uint8Array, rows: number): CityTitle[] {
  return titles(readTable(bytes, "titles/1"), rows);
}

export interface AreaTitle extends CityTitle { kind: number; code: string }

export function decodeAreaTitles(bytes: Uint8Array, rows: number): AreaTitle[] {
  const table = readTable(bytes, "country-titles/1");
  const kinds = integers(table, "kind", Uint8Array);
  const codes = column(table, "code");
  return titles(table, rows).map((row, i) => {
    const kind = kinds[i], code = codes[i];
    if ((kind !== 1 && kind !== 2 && kind !== 5) || typeof code !== "string") {
      throw new Error("Invalid country or region title");
    }
    return {...row, kind, code};
  });
}
