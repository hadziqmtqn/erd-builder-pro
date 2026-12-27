import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import mysql from "mysql2/promise";
import { mysqlConnector } from "./mysql.js";
import { postgresqlConnector } from "./postgresql.js";
import type { ConnectionInfo } from "./types.js";
import { buildCreateTableSql, buildStructureStatements } from "../../routes/connections/structure-helpers.js";
import { buildIndexStatements } from "../../routes/connections/structure-index.js";
import { validateImportSql } from "../../routes/connections/structure.controller.js";

const suite = process.env.DB_CLIENT_INTEGRATION === "1" ? describe : describe.skip;
const connection = { host: "127.0.0.1", user: "erdbpro_test", password: "erdbpro_test", database: "dbclient_test" };
const pgInfo: ConnectionInfo = { ...connection, type: "postgresql", port: Number(process.env.DB_CLIENT_PG_PORT || 55432), sslMode: "disable" };
const mysqlInfo: ConnectionInfo = { ...connection, type: "mysql", port: Number(process.env.DB_CLIENT_MYSQL_PORT || 53306), sslMode: "disable" };

/** The request of a form that takes the index for a list of columns. */
const listOfColumns = (index: { is_unique: boolean; algorithm?: string | null }, columns: string[]) =>
  ({ name: "i_2", columns, is_unique: index.is_unique, algorithm: String(index.algorithm).toLowerCase() });

suite("PostgreSQL indexes that are more than their columns", () => {
  let client: pg.Client;

  const run = async (statements: string[]) => { for (const sql of statements) await client.query(sql); };
  const create = async (index = "") => client.query(`
    DROP TABLE IF EXISTS integration_indexes;
    CREATE TABLE integration_indexes (id BIGINT PRIMARY KEY, email TEXT, status TEXT, tags TEXT[], during TSRANGE, "a,b" INT, a INT, b INT);
    ${index}`);
  const read = async () => (await postgresqlConnector.fetchSchema(client, pgInfo)).find(table => table.table_name === "integration_indexes")!;
  const indexOf = (table: Awaited<ReturnType<typeof read>>, name = "i") => table.indexes!.find(index => index.name === name)!;
  // What PostgreSQL itself stores for every index of the table and for the constraint behind it.
  const stored = async () => (await client.query(`
    SELECT ix.indexrelid::regclass::text AS name, pg_get_indexdef(ix.indexrelid) AS index, pg_get_constraintdef(con.oid) AS constraint
    FROM pg_index ix LEFT JOIN pg_constraint con ON con.conindid = ix.indexrelid
    WHERE ix.indrelid = 'integration_indexes'::regclass ORDER BY 1`)).rows;

  beforeAll(async () => {
    client = new pg.Client({ ...connection, port: pgInfo.port });
    await client.connect();
  });
  afterAll(async () => {
    await client.query("DROP TABLE IF EXISTS integration_indexes");
    await client.end();
  });

  const definitions = [
    "CREATE UNIQUE INDEX i ON integration_indexes (email, lower(status))",
    "CREATE INDEX i ON integration_indexes (lower(status))",
    "CREATE UNIQUE INDEX i ON integration_indexes (email) WHERE status = 'it''s active'",
    "CREATE UNIQUE INDEX i ON integration_indexes (email) INCLUDE (status)",
    "CREATE INDEX i ON integration_indexes (email DESC NULLS LAST, status)",
    "CREATE INDEX i ON integration_indexes (email text_pattern_ops)",
    'CREATE INDEX i ON integration_indexes (email COLLATE "C")',
    "CREATE UNIQUE INDEX i ON integration_indexes (email) NULLS NOT DISTINCT",
    "CREATE INDEX i ON integration_indexes (email) WITH (fillfactor = 70)",
    "CREATE INDEX i ON integration_indexes USING gin (tags)",
    "CREATE INDEX i ON integration_indexes USING gist (during)",
    "CREATE INDEX i ON integration_indexes USING brin (id)",
    'CREATE INDEX i ON integration_indexes ("a,b")',
    "ALTER TABLE integration_indexes ADD CONSTRAINT i UNIQUE (email) INCLUDE (status)",
    "ALTER TABLE integration_indexes ADD CONSTRAINT i UNIQUE (email) DEFERRABLE INITIALLY DEFERRED",
    "ALTER TABLE integration_indexes ADD CONSTRAINT i EXCLUDE USING gist (during WITH &&) WHERE (id > 0)",
  ];

  it.each(definitions)("shows the whole definition: %s", async definition => {
    await create(definition);
    const before = await stored();
    const index = indexOf(await read());
    const shown = validateImportSql("postgresql", index.definition!);
    await client.query(definition.startsWith("ALTER") ? "ALTER TABLE integration_indexes DROP CONSTRAINT i" : "DROP INDEX i");
    await run(shown);
    expect(await stored()).toEqual(before);
    expect(index.definition).toContain(index.column_name);
  });

  it.each(definitions)("changes only the name: %s", async definition => {
    await create(definition);
    const before = await stored();
    await run(buildIndexStatements("postgresql", await read(), { indexName: "i", index: { name: "i_2" } }));
    expect(await stored()).toEqual(before.map(row => row.name === "i" ? { ...row, name: "i_2", index: row.index.replace("INDEX i ", "INDEX i_2 ") } : row));
  });

  it.each(definitions)("refuses to write it back as columns: %s", async definition => {
    await create(definition);
    const table = await read();
    for (const columns of [["email"], ["email", "status"], ["a", "b"]]) {
      expect(() => buildIndexStatements("postgresql", table, { indexName: "i", index: listOfColumns(indexOf(table), columns) })).toThrow("can only be renamed or deleted");
    }
  });

  it.each(definitions)("is in the table SQL: %s", async definition => {
    await create(`${definition}; CREATE INDEX j ON integration_indexes (email)`);
    const before = await stored();
    const sql = buildCreateTableSql("postgresql", await read());
    await client.query("DROP TABLE integration_indexes");
    await run(validateImportSql("postgresql", sql));
    expect(await stored()).toEqual(before);
  });

  it.each(definitions)("deletes it: %s", async definition => {
    await create(definition);
    await run(buildIndexStatements("postgresql", await read(), { deleteIndexName: "i" }));
    expect(await stored()).toMatchObject([{ name: "integration_indexes_pkey" }]);
  });

  it("shows a definition that also covers the partitions of a table", async () => {
    await client.query("DROP TABLE IF EXISTS integration_parts; CREATE TABLE integration_parts (id BIGINT, email TEXT) PARTITION BY RANGE (id); CREATE TABLE integration_parts_1 PARTITION OF integration_parts FOR VALUES FROM (0) TO (9)");
    try {
      await client.query("CREATE UNIQUE INDEX parts_email ON integration_parts (id, lower(email))");
      const isValid = async () => (await client.query("SELECT indisvalid FROM pg_index WHERE indexrelid = 'parts_email'::regclass")).rows[0].indisvalid;
      const table = (await postgresqlConnector.fetchSchema(client, pgInfo)).find(item => item.table_name === "integration_parts")!;
      expect(await isValid()).toBe(true);
      await client.query("DROP INDEX parts_email");
      await client.query(table.indexes![0].definition!);
      expect(await isValid()).toBe(true);
    } finally {
      await client.query("DROP TABLE integration_parts");
    }
  });

  it("keeps the INCLUDE of a primary key in the table SQL", async () => {
    await create("ALTER TABLE integration_indexes DROP CONSTRAINT integration_indexes_pkey, ADD PRIMARY KEY (id) INCLUDE (email)");
    const before = await stored();
    const table = await read();
    expect(indexOf(table, "integration_indexes_pkey").column_name).toBe("PRIMARY KEY (id) INCLUDE (email)");
    const sql = buildCreateTableSql("postgresql", table);
    await client.query("DROP TABLE integration_indexes");
    await run(validateImportSql("postgresql", sql));
    expect(await stored()).toEqual(before);
  });

  it("still edits an index that is only its columns", async () => {
    await create("CREATE INDEX i ON integration_indexes (status, email); ALTER TABLE integration_indexes ADD CONSTRAINT k UNIQUE (email); CREATE UNIQUE INDEX p ON integration_indexes (status) WHERE id > 0");
    const table = await read();
    expect(indexOf(table)).toEqual({ name: "i", algorithm: "btree", is_unique: false, is_primary: false, column_name: "status,email" });
    expect(indexOf(table, "k")).toEqual({ name: "k", algorithm: "btree", is_unique: true, is_primary: false, column_name: "email" });

    await run(buildIndexStatements("postgresql", table, { indexName: "i", index: { name: "i_2", columns: ["status"], is_unique: true, algorithm: "btree" } }));
    await run(buildIndexStatements("postgresql", table, { indexName: "k", index: { name: "k_2", columns: ["email"], is_unique: true, algorithm: "btree" } }));
    expect(await stored()).toMatchObject([
      { name: "i_2", index: "CREATE UNIQUE INDEX i_2 ON public.integration_indexes USING btree (status)", constraint: null },
      { name: "integration_indexes_pkey" },
      { name: "k_2", constraint: "UNIQUE (email)" },
      { name: "p" },
    ]);
  });
});

suite("MySQL indexes that are more than their columns", () => {
  let client: mysql.Connection;

  const run = async (statements: string[]) => { for (const sql of statements) await client.execute(sql); };
  const create = async (...keys: string[]) => {
    await client.query("DROP TABLE IF EXISTS integration_indexes");
    await client.query(`CREATE TABLE integration_indexes (${["id BIGINT PRIMARY KEY", "email VARCHAR(255)", "status VARCHAR(20)", "tags JSON", "place POINT NOT NULL SRID 0", "`a,b` INT", "a INT", "b INT", ...keys].join(", ")})`);
  };
  const read = async () => (await mysqlConnector.fetchSchema(client, mysqlInfo)).find(table => table.table_name === "integration_indexes")!;
  const indexOf = (table: Awaited<ReturnType<typeof read>>, name = "i") => table.indexes!.find(index => index.name === name)!;
  // What MySQL itself stores for every index of the table. It only repeats USING BTREE when the statement had it.
  const stored = async () => String((await client.query("SHOW CREATE TABLE integration_indexes") as any)[0][0]["Create Table"])
    .split("\n").filter(line => /^\s+(?:[A-Z]+ )?KEY /.test(line)).map(line => line.trim().replace(/,$/, "").replace(" USING BTREE", ""));

  beforeAll(async () => { client = await mysql.createConnection({ ...connection, port: mysqlInfo.port }); });
  afterAll(async () => {
    await client.query("DROP TABLE IF EXISTS integration_indexes");
    await client.end();
  });

  const definitions = [
    "UNIQUE KEY i (email, (lower(status)))",
    "KEY i ((lower(status)) DESC)",
    "UNIQUE KEY i (email(10), status)",
    "KEY i (email(5) DESC, status)",
    "KEY i (email) INVISIBLE",
    "KEY i (email) COMMENT 'it''s C:\\\\new é€'",
    "KEY i ((concat(status, 'it''s C:\\\\new é€')))",
    "KEY i ((CAST(tags->'$[*]' AS UNSIGNED ARRAY)))",
    "KEY i (`a,b`)",
    "FULLTEXT KEY i (email)",
    "FULLTEXT KEY i (email, status) WITH PARSER ngram",
    "SPATIAL KEY i (place)",
  ];

  it.each(definitions)("shows the whole definition: %s", async definition => {
    await create(definition);
    const before = await stored();
    const index = indexOf(await read());
    const shown = validateImportSql("mysql", index.definition!);
    await client.query("DROP INDEX i ON integration_indexes");
    await run(shown);
    expect(await stored()).toEqual(before);
    expect(index.definition).toContain(index.column_name);
  });

  it.each(definitions)("changes only the name: %s", async definition => {
    await create(definition);
    const before = await stored();
    await run(buildIndexStatements("mysql", await read(), { indexName: "i", index: { name: "i_2" } }));
    expect(await stored()).toEqual(before.map(line => line.replace("KEY `i` ", "KEY `i_2` ")));
  });

  it.each(definitions)("refuses to write it back as columns: %s", async definition => {
    await create(definition);
    const table = await read();
    for (const columns of [["email"], ["email", "status"], ["a", "b"]]) {
      expect(() => buildIndexStatements("mysql", table, { indexName: "i", index: listOfColumns(indexOf(table), columns) })).toThrow("can only be renamed or deleted");
    }
  });

  it.each(definitions)("deletes it: %s", async definition => {
    await create(definition);
    await run(buildIndexStatements("mysql", await read(), { deleteIndexName: "i" }));
    expect(await stored()).toEqual(["PRIMARY KEY (`id`)"]);
  });

  it("writes a comment for a session with NO_BACKSLASH_ESCAPES", async () => {
    const [[{ initialMode }]] = await client.query("SELECT @@SESSION.sql_mode AS initialMode") as any;
    await create(definitions.find(definition => definition.includes("COMMENT"))!);
    const before = await stored();
    await client.query("SET SESSION sql_mode = ?", [`${initialMode},NO_BACKSLASH_ESCAPES`]);
    try {
      const { definition } = indexOf(await read());
      await client.query("DROP INDEX i ON integration_indexes");
      await run([definition!]);
    } finally {
      await client.query("SET SESSION sql_mode = ?", [initialMode]);
    }
    expect(await stored()).toEqual(before);
  });

  it("still edits an index that is only its columns", async () => {
    await create("KEY i (status, email)", "UNIQUE KEY p (status(5))");
    const table = await read();
    expect(indexOf(table)).toEqual({ name: "i", algorithm: "BTREE", is_unique: false, is_primary: false, column_name: "status,email" });
    await run(buildIndexStatements("mysql", table, { indexName: "i", index: { name: "i_2", columns: ["status"], is_unique: true, algorithm: "btree" } }));
    expect(await stored()).toEqual(["PRIMARY KEY (`id`)", "UNIQUE KEY `i_2` (`status`)", "UNIQUE KEY `p` (`status`(5))"]);
  });

  it("deletes a composite UNIQUE index together with one of its columns", async () => {
    const drop = async (deleteColumnName: string) => run(buildStructureStatements("mysql", await read(), { deleteColumnName }));
    await create("UNIQUE KEY u (email, status)", "UNIQUE KEY e (status, (lower(email)))", "UNIQUE KEY p (a, status(5))", "UNIQUE KEY s (status)", "UNIQUE KEY other (a, b)", "KEY k (status, a)");
    await drop("status");
    expect(await stored()).toEqual(["PRIMARY KEY (`id`)", "UNIQUE KEY `other` (`a`,`b`)", "KEY `k` (`a`)"]);
  });

  it("keeps the column and the UNIQUE index when a foreign key needs the index", async () => {
    await client.query("DROP TABLE IF EXISTS integration_parents");
    await client.query("CREATE TABLE integration_parents (id INT PRIMARY KEY)");
    try {
      await create("UNIQUE KEY u (a, status)", "CONSTRAINT needs_u FOREIGN KEY (a) REFERENCES integration_parents (id)");
      const before = await stored();
      await expect(run(buildStructureStatements("mysql", await read(), { deleteColumnName: "status" }))).rejects.toThrow("needed in a foreign key constraint");
      expect(await stored()).toEqual(before);
    } finally {
      await client.query("DROP TABLE IF EXISTS integration_indexes");
      await client.query("DROP TABLE integration_parents");
    }
  });
});
