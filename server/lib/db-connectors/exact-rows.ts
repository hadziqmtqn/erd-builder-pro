import pg from "pg";
import type { DbCell } from "../../../src/lib/db-cell.js";
import type { DbType } from "./types.js";

/**
 * Reads rows with every value as the database holds it (BUG-193). The drivers turn a date into a JavaScript Date, bytes
 * into a Buffer and a large integer into a rounded number, and JSON then changes them again. After that nothing can tell
 * what the stored value was, so the values are taken as text here, before the driver converts them.
 */
export type ExactRows = { columns: string[]; rows: Record<string, DbCell>[] };

const bytes = (value: Uint8Array): { hex: string } => ({ hex: Buffer.from(value).toString("hex") });

// ── PostgreSQL: its own text is exact, so only the types below become something else than text ──

/** NaN and infinity stay text, and so does -0, because JSON has none of them. */
const pgNumber = (text: string) => {
  const number = Number(text);
  return Number.isFinite(number) && !Object.is(number, -0) ? number : text;
};
const pgScalars = new Map<number, (text: string) => DbCell>([
  [16, text => text === "t"], // bool
  [21, pgNumber], [23, pgNumber], [26, pgNumber], // int2, int4, oid
  [700, pgNumber], [701, pgNumber], // float4, float8
  [114, json => ({ json })], [3802, json => ({ json })], // json, jsonb
]);
/** The array types that pg knows, each with the type of its items; 0 for items that stay text. */
const pgArrays = new Map<number, number>([
  [1000, 16], [1005, 21], [1007, 23], [1028, 26], [1021, 700], [1022, 701], [199, 114], [3807, 3802],
  ...[651, 791, 1001, 1008, 1009, 1014, 1015, 1016, 1017, 1040, 1041, 1115, 1182, 1183, 1185, 1187, 1231, 1270, 2951, 3907]
    .map((oid): [number, number] => [oid, 0]),
]);

function pgArray(array: string, itemType: number): DbCell {
  const item = (text: string | null) => {
    if (text === null) return null;
    if (itemType === 114 || itemType === 3802) return JSON.parse(text);
    return pgScalars.get(itemType)?.(text) ?? text;
  };
  // The declared type of arrayParser is that of an older version.
  return { array, items: (pg.types.arrayParser as any).create(array, item).parse() };
}

const pgTypes = {
  getTypeParser: (oid: number) => {
    const itemType = pgArrays.get(oid);
    if (itemType !== undefined) return (text: string) => pgArray(text, itemType);
    return pgScalars.get(oid) ?? ((text: string) => text);
  },
};

// ── MySQL ──

/** What mysql2 gives to `typeCast` for a column. */
type MysqlField = { type: string; buffer(): Buffer | null; string(encoding?: string): string | null };

/** A geometry as MySQL stores it, 4 bytes of SRID and then WKB, as the text that people know. Throws on bytes that are something else. */
function geometryText(value: Buffer): string {
  const srid = value.readUInt32LE(0);
  let at = 4;
  const read = (): { name: string; body: string } => {
    const little = value[at] === 1;
    at += 1;
    const count = () => { at += 4; return little ? value.readUInt32LE(at - 4) : value.readUInt32BE(at - 4); };
    const number = () => { at += 8; return little ? value.readDoubleLE(at - 8) : value.readDoubleBE(at - 8); };
    const point = () => `${number()} ${number()}`;
    const list = (item: () => string) => `(${Array.from({ length: count() }, item).join(",")})`;
    const type = count();
    const [name, body] = [
      ["POINT", () => `(${point()})`],
      ["LINESTRING", () => list(point)],
      ["POLYGON", () => list(() => list(point))],
      ["MULTIPOINT", () => list(() => read().body)],
      ["MULTILINESTRING", () => list(() => read().body)],
      ["MULTIPOLYGON", () => list(() => read().body)],
      ["GEOMETRYCOLLECTION", () => list(() => { const item = read(); return item.name + item.body; })],
    ][type - 1] as [string, () => string];
    return { name, body: body() };
  };
  const { name, body } = read();
  return `${srid ? `SRID=${srid};` : ""}${name}${body}`;
}

function mysqlCell(field: MysqlField, next: () => unknown): unknown {
  if (field.type === "JSON") {
    const json = field.string("utf8");
    return json === null ? null : { json };
  }
  if (field.type === "GEOMETRY" || field.type === "VECTOR") {
    const value = field.buffer();
    if (value === null) return null;
    if (field.type === "VECTOR") return bytes(value);
    try { return { ...bytes(value), text: geometryText(value) }; } catch { return bytes(value); }
  }
  // mysql2 remembers how to read a table without the precision of its columns, so `next()` can give .050 as .5 after
  // DATETIME became DATETIME(3). `string()` reads the precision each time.
  if (["DATE", "DATETIME", "TIMESTAMP", "NEWDATE"].includes(field.type)) return field.string();
  const value = next();
  if (Buffer.isBuffer(value)) return bytes(value);
  return Object.is(value, -0) ? "-0" : value;
}

// ── SQLite ──

/** With `useBigInt` an INTEGER is a BigInt and a REAL a number, which is the only way to tell 1 from 1.0. */
function sqliteCell(value: unknown): DbCell {
  if (typeof value === "bigint") {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : { number: String(value) };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { number: value > 0 ? "9e999" : "-9e999" };
    return Number.isInteger(value) && !String(value).includes("e") ? { number: `${value}.0` } : value;
  }
  return value instanceof Uint8Array ? bytes(value) : value as DbCell;
}

/** Runs a SELECT on a client of `getConnector(type)`. */
export async function readRows(type: DbType, client: any, sql: string, params: unknown[] = []): Promise<ExactRows> {
  if (type === "postgresql") {
    const { fields, rows } = await client.query({ text: sql, values: params, types: pgTypes });
    return { columns: fields.map((field: any) => field.name), rows };
  }
  if (type === "mysql") {
    const [rows, fields] = await client.execute({ sql, values: params, typeCast: mysqlCell });
    return { columns: (fields || []).map((field: any) => field.name), rows: Array.isArray(rows) ? rows : [] };
  }
  const [result] = client.exec(sql, params, { useBigInt: true });
  if (!result) return { columns: [], rows: [] };
  const columns: string[] = result.columns;
  return { columns, rows: result.values.map((values: unknown[]) => Object.fromEntries(columns.map((name, i) => [name, sqliteCell(values[i])]))) };
}

/** Reads with the TIMESTAMP values of MySQL in `timeZone`; otherwise they are in the time zone of the server. */
export async function inMysqlTimeZone<T>(client: any, timeZone: string, read: () => Promise<T>): Promise<T> {
  await client.query("SET time_zone = ?", [timeZone]);
  try {
    return await read();
  } finally {
    await client.query("SET time_zone = DEFAULT");
  }
}

/**
 * The values of a row that came back from the browser, as parameters for the driver. An edited value is text; a key is
 * the cell as it was read. Rows of SQLite cannot be edited, so its numbers never come back.
 */
export function rowParameters(row: Record<string, any>): Record<string, any> {
  const parameter = (value: any) => typeof value?.hex === "string" ? Buffer.from(value.hex, "hex") : value?.array ?? value?.json ?? value;
  return Object.fromEntries(Object.entries(row).map(([column, value]) => [column, parameter(value)]));
}
