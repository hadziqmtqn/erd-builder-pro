import { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { fetchSchemaForClient, getConnector } from "../../lib/db-connectors/registry.js";
import type { DbType, TableSchema } from "../../lib/db-connectors/types.js";
import { logger } from "../../lib/logger.js";
import * as catalogsService from "./catalogs.service.js";
import { buildCatalogConnectionInfo } from "./middleware.js";
import { readForeignKeys, readSequences, readSequenceValues } from "./postgresql-table-sql.js";
import { buildCreateTableSql } from "./structure-helpers.js";

/** Answers with what `read` gives for the table in the request. */
async function sendTableSql(req: ExpressRequest, res: ExpressResponse, read: (type: DbType, client: any, table: TableSchema) => Promise<object>) {
  const userId = (req as any).user.id;
  const { id } = req.params;
  const { table } = req.body;

  if (!table?.trim()) return res.status(400).json({ error: "table name is required" });

  try {
    const catalog = await catalogsService.findCatalogById(id, userId);
    if (!catalog) return res.status(404).json({ error: "Catalog not found" });

    const info = buildCatalogConnectionInfo(catalog);
    const { client, release } = await getConnector(info.type).connect(info);

    try {
      const schema = await fetchSchemaForClient(client, info);
      const tableSchema = schema.find((item: any) => item.table_name === table);
      if (!tableSchema) return res.status(400).json({ error: "Invalid table name" });
      res.json(await read(info.type, client, tableSchema));
    } finally {
      release();
    }
  } catch (err: any) {
    logger.error({ err }, "Error fetching structure SQL");
    res.status(500).json({ error: `Failed to fetch structure SQL: ${err.message}` });
  }
}

/** The SQL that creates a table. PostgreSQL also gives `foreign_keys`, which are not in that SQL. */
export function getStructureSql(req: ExpressRequest, res: ExpressResponse) {
  return sendTableSql(req, res, async (type, client, table) => {
    if (type === "mysql") {
      const [rows] = await client.execute(`SHOW CREATE TABLE \`${table.table_name.replace(/`/g, "``")}\``);
      const createTable = rows?.[0]?.["Create Table"];
      return { sql: createTable ? `${createTable};` : buildCreateTableSql(type, table) };
    }

    if (type === "sqlite") {
      // The index of a UNIQUE or PRIMARY KEY rule has no statement of its own: it is in that of the table.
      const rows = client.exec("SELECT sql FROM sqlite_master WHERE type IN ('table', 'index') AND tbl_name = ? AND sql IS NOT NULL ORDER BY type DESC, rowid", [table.table_name]);
      // SQLite keeps a comment at the end of a statement, which would hide the semicolon.
      const statements: string[] = (rows[0]?.values || []).map(([sql]: [string]) => /--.*$/.test(sql) ? `${sql}\n;` : `${sql};`);
      return { sql: statements.join("\n\n") || buildCreateTableSql(type, table) };
    }

    return { sql: buildCreateTableSql(type, table, await readSequences(client, table)), foreign_keys: await readForeignKeys(client, table) };
  });
}

/** For the end of the rows of a table in a SQL export: where its sequences go on. Only PostgreSQL needs that. */
export function getSequenceValues(req: ExpressRequest, res: ExpressResponse) {
  return sendTableSql(req, res, async (type, client, table) => ({ sequences: type === "postgresql" ? await readSequenceValues(client, table) : [] }));
}
