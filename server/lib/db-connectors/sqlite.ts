import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import initSqlJs from "sql.js";
import type { ConnectionInfo, ConnectorClient, ForeignKeySchema, TableSchema, DbConnector } from "./types.js";
import { readSqliteIndex } from "./index-definition.js";
import { logger } from "../logger.js";

type CachedDatabase = { db: any; signature: string; refs: number };
// ponytail: one in-process SQLite handle per file; mtime/size changes trigger a reload.
const databases = new Map<string, CachedDatabase>();
let sqlPromise: ReturnType<typeof initSqlJs> | null = null;

// The bundled server (Desktop, CLI) ships the WASM next to index.js; source runs read it from node_modules.
function sqlWasmPath() {
  const bundled = fileURLToPath(new URL("sql-wasm.wasm", import.meta.url));
  return fs.existsSync(bundled) ? bundled : createRequire(import.meta.url).resolve("sql.js/dist/sql-wasm.wasm");
}

function getSql() {
  // Reading the WASM here makes a missing file a normal rejection; sql.js's own loader aborts the process (BUG-064).
  return sqlPromise || (sqlPromise = Promise.resolve()
    .then(() => initSqlJs({ wasmBinary: fs.readFileSync(sqlWasmPath()) }))
    .catch((err) => { sqlPromise = null; throw err; }));
}

function fileSignature(path: string) {
  const stat = fs.statSync(path);
  return `${stat.mtimeMs}:${stat.size}`;
}

/** Overwrites the file in place. It is not emptied first, so a full disk still has room to put `original` back. */
function overwriteFile(path: string, content: Uint8Array, original: Uint8Array) {
  const write = (bytes: Uint8Array) => {
    fs.writeFileSync(path, bytes, { flag: "r+" });
    fs.truncateSync(path, bytes.length);
  };
  try {
    write(content);
  } catch (err) {
    try { write(original); } catch (restoreErr) { logger.error({ err: restoreErr }, "Could not put the SQLite file back after a failed write"); }
    throw err;
  }
}

/**
 * Changes a database file completely or not at all (BUG-196). `change` works on its own copy, so when it fails, nothing
 * of it is left in the copy that the other requests share.
 */
export async function changeSqliteFile(path: string, change: (db: any) => void) {
  const SQL = await getSql();
  // Nothing may wait from here to the write, or two changes at the same time would overwrite each other.
  const original = fs.readFileSync(path);
  const db = new SQL.Database(new Uint8Array(original)); // sql.js writes into the bytes it is given
  try {
    change(db);
    overwriteFile(path, db.export(), original);
  } finally {
    db.close();
  }
  // The shared copy is old now, even when the size and time of the file are the same. Its last reader closes it.
  const shared = databases.get(path);
  databases.delete(path);
  if (shared?.refs === 0) shared.db.close();
}

/** A table and its rows from `PRAGMA table_info`: cid, name, type, notnull, dflt_value, pk. */
type TableInfo = { name: string; columns: any[][] };

/** SQLite takes names that differ only in the case of the letters A to Z as the same name. */
const nameKey = (name: string) => name.replace(/[A-Z]+/g, letters => letters.toLowerCase());

/**
 * The foreign keys from `PRAGMA foreign_key_list`, which repeats the names as the key wrote them and gives no parent
 * column when the key names none. SQLite then takes the primary key of the parent, in the order of that key.
 */
function readForeignKeys(tableName: string, rows: any[][], tables: Map<string, TableInfo>): ForeignKeySchema[] {
  return rows.map(([id, position, refTable, column, refColumn, on_update, on_delete]) => {
    const parent = tables.get(nameKey(refTable));
    const primaryKey = (parent?.columns || []).filter(item => item[5] > 0).sort((a, b) => a[5] - b[5]);
    const isWholeKey = primaryKey.length === rows.filter(row => row[0] === id).length;
    const target = refColumn === null
      ? isWholeKey && primaryKey[position]
      : parent?.columns.find(item => nameKey(item[1]) === nameKey(refColumn));
    return {
      column,
      ref_table: parent?.name ?? refTable,
      ref_column: target ? target[1] : refColumn ?? "",
      constraint_name: `fk_${tableName}_${column}`,
      on_update,
      on_delete,
    };
  });
}

export const sqliteConnector: DbConnector = {
  async connect(info: ConnectionInfo): Promise<ConnectorClient> {
    const signature = fileSignature(info.database);
    const current = databases.get(info.database);
    if (current?.signature === signature) {
      current.refs += 1;
      let released = false;
      return {
        client: current.db,
        release: () => {
          if (!released) { released = true; current.refs -= 1; }
        },
      };
    }

    if (current?.refs === 0) current.db.close();
    const SQL = await getSql();
    const entry: CachedDatabase = { db: new SQL.Database(fs.readFileSync(info.database)), signature, refs: 1 };
    databases.set(info.database, entry);
    let released = false;
    return {
      client: entry.db,
      release: () => {
        if (!released) {
          released = true;
          entry.refs -= 1;
          if (entry !== databases.get(info.database) && entry.refs === 0) entry.db.close();
        }
      },
    };
  },

  async test(info: ConnectionInfo): Promise<string> {
    const start = Date.now();
    const SQL = await getSql();
    const buffer = fs.readFileSync(info.database);
    const db = new SQL.Database(buffer);
    try {
      // `SELECT 1` also works on a file that is no database, because SQLite reads the file only when it has to.
      db.exec("SELECT count(*) FROM sqlite_master");
    } finally {
      db.close();
    }
    return `OK (${Date.now() - start}ms)`;
  },

  async fetchSchema(client: any, _info: ConnectionInfo): Promise<TableSchema[]> {
    const db = client as any;
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
    if (!tables.length) return [];

    // A foreign key needs the columns of its parent, so the columns of every table come first.
    const tableInfo = new Map<string, TableInfo>(tables[0].values.map(([name]: any[]) =>
      [nameKey(name), { name, columns: db.exec(`PRAGMA table_info("${name}")`)[0]?.values || [] }]));

    const rows: TableSchema[] = [];
    for (const { name: tableName, columns: colInfo } of tableInfo.values()) {
      const columns = colInfo.map(col => ({
        name: col[1],
        type: col[2],
        column_default: col[4],
        is_pk: col[5] > 0, // the position in the primary key, from 1
        is_nullable: col[3] === 0,
        sort_order: col[0] + 1,
      }));

      // Fetch foreign keys
      const fkInfo = db.exec(`PRAGMA foreign_key_list("${tableName}")`);
      const foreign_keys = readForeignKeys(tableName, fkInfo[0]?.values || [], tableInfo);

      const indexInfo = db.exec(`PRAGMA index_list("${tableName}")`);
      const indexes = indexInfo[0]?.values.map((idx: any[]) => {
        // The last field tells the parts of the index from the columns that SQLite adds to find the row.
        const parts = db.exec(`PRAGMA index_xinfo("${idx[1]}")`)[0]?.values.filter((part: any[]) => part[5] === 1) || [];
        return readSqliteIndex({
          name: idx[1],
          algorithm: 'BTREE',
          is_unique: idx[2] === 1,
          is_primary: idx[3] === 'pk',
          is_partial: idx[4] === 1,
          parts: parts.map((part: any[]) => ({ column: part[2], is_descending: part[3] === 1, collation: part[4] })),
          sql: db.exec("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?", [idx[1]])[0]?.values[0][0] ?? null,
        });
      }) || [];

      rows.push({ table_name: tableName, columns, foreign_keys, indexes });
    }
    return rows;
  },
};
