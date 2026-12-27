import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import mysql from "mysql2/promise";
import { postgresqlConnector } from "./postgresql.js";
import { mysqlConnector } from "./mysql.js";
import type { ConnectionInfo, TableSchema } from "./types.js";
import { buildRecordDelete, buildRecordInsert, buildRecordUpdate, buildRecordWhere, validateDefaultColumns, validateRecordValues } from "../../routes/connections/record-helpers.js";
import { buildConstraintStatements, buildStructureStatements } from "../../routes/connections/structure-helpers.js";
import { buildIndexStatements } from "../../routes/connections/structure-index.js";
import { columnDefaultPatch, editableTextColumnDefault } from "../../../src/lib/db-client-default-options.js";

const enabled = process.env.DB_CLIENT_INTEGRATION === "1";
const suite = enabled ? describe : describe.skip;
const allowedColumns = new Set(["id", "name", "role", "active", "updated_at"]);

const pgInfo: ConnectionInfo = {
  type: "postgresql",
  host: "127.0.0.1",
  port: Number(process.env.DB_CLIENT_PG_PORT || 55432),
  user: "erdbpro_test",
  password: "erdbpro_test",
  database: "dbclient_test",
  sslMode: "disable",
};

const mysqlInfo: ConnectionInfo = {
  type: "mysql",
  host: "127.0.0.1",
  port: Number(process.env.DB_CLIENT_MYSQL_PORT || 53306),
  user: "erdbpro_test",
  password: "erdbpro_test",
  database: "dbclient_test",
  sslMode: "disable",
};

function table(schema: TableSchema[], name: string) {
  const result = schema.find(item => item.table_name === name);
  expect(result, `Expected table ${name}`).toBeDefined();
  return result!;
}

suite("DB Client real database integration", () => {
  let pgClient: pg.Client;
  let mysqlClient: mysql.Connection;

  beforeAll(async () => {
    pgClient = new pg.Client({
      host: pgInfo.host,
      port: pgInfo.port,
      user: pgInfo.user,
      password: pgInfo.password,
      database: pgInfo.database,
    });
    await pgClient.connect();
    await pgClient.query(`
      DROP TABLE IF EXISTS integration_posts, integration_users CASCADE;
      CREATE TABLE integration_users (
        id BIGSERIAL PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMP(3) WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      COMMENT ON TABLE integration_users IS 'DB Client integration users';
      CREATE UNIQUE INDEX integration_users_name_key ON integration_users (name);
      CREATE TABLE integration_posts (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES integration_users(id) ON DELETE CASCADE,
        title TEXT NOT NULL
      );
    `);

    mysqlClient = await mysql.createConnection({
      host: mysqlInfo.host,
      port: mysqlInfo.port,
      user: mysqlInfo.user,
      password: mysqlInfo.password,
      database: mysqlInfo.database,
    });
    await mysqlClient.query("DROP TABLE IF EXISTS integration_posts");
    await mysqlClient.query("DROP TABLE IF EXISTS integration_users");
    await mysqlClient.query(`
      CREATE TABLE integration_users (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        role ENUM('member', 'admin') NOT NULL DEFAULT 'member',
        active TINYINT(1) NOT NULL DEFAULT 1,
        updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        UNIQUE KEY integration_users_name_key (name)
      ) COMMENT='DB Client integration users'
    `);
    await mysqlClient.query(`
      CREATE TABLE integration_posts (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        title TEXT NOT NULL,
        CONSTRAINT integration_posts_user_fk FOREIGN KEY (user_id)
          REFERENCES integration_users(id) ON DELETE CASCADE
      )
    `);
  }, 60_000);

  afterAll(async () => {
    await pgClient?.end();
    await mysqlClient?.end();
  });

  it("connects and reads PostgreSQL metadata with valid temporal precision", async () => {
    await expect(postgresqlConnector.test(pgInfo)).resolves.toMatch(/^OK \(\d+ms\)$/);
    const schema = await postgresqlConnector.fetchSchema(pgClient, pgInfo);
    const users = table(schema, "integration_users");
    const posts = table(schema, "integration_posts");
    const updatedAt = users.columns.find(column => column.name === "updated_at");

    expect(users.comment).toBe("DB Client integration users");
    expect(updatedAt?.full_type).toBe("timestamp(3) without time zone");
    expect(users.indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "integration_users_name_key", is_unique: true }),
    ]));
    expect(posts.foreign_keys).toEqual(expect.arrayContaining([
      expect.objectContaining({ column: "user_id", ref_table: "integration_users", on_delete: "CASCADE" }),
    ]));

    const statements = buildStructureStatements("postgresql", users, {
      columnName: "updated_at",
      column: { name: "updated_at", type: "TIMESTAMP(3)", is_nullable: false, column_default: "CURRENT_TIMESTAMP" },
    }, schema);
    for (const statement of statements) await pgClient.query(statement);
  });

  it("executes PostgreSQL record helpers against the real driver", async () => {
    const insert = buildRecordInsert("postgresql", { name: "Alice", role: "admin", active: true }, allowedColumns);
    const inserted = await pgClient.query(`INSERT INTO integration_users${insert.sql} RETURNING id`, insert.params);
    const id = inserted.rows[0].id;
    const update = buildRecordUpdate("postgresql", { role: "member" }, { id }, allowedColumns);
    await pgClient.query(`UPDATE integration_users${update.sql}`, update.params);
    const filter = buildRecordWhere("postgresql", [{ enabled: true, column: "name", operator: "CONTAINS", value: "ali" }], allowedColumns);
    const selected = await pgClient.query(`SELECT name, role FROM integration_users${filter.sql}`, filter.params);
    expect(selected.rows).toEqual([{ name: "Alice", role: "member" }]);
    // The default UI filter is "first column CONTAINS": on a bigint id it used to fail with "operator does not exist".
    const numeric = buildRecordWhere("postgresql", [{ enabled: true, column: "id", operator: "CONTAINS", value: String(id) }], allowedColumns);
    const byId = await pgClient.query(`SELECT name FROM integration_users${numeric.sql}`, numeric.params);
    expect(byId.rows).toEqual([{ name: "Alice" }]);
    const deletion = buildRecordDelete("postgresql", { id }, allowedColumns);
    await pgClient.query(`DELETE FROM integration_users${deletion.sql}`, deletion.params);
  });

  it("connects and reads MySQL metadata with enum, boolean, index and relation", async () => {
    await expect(mysqlConnector.test(mysqlInfo)).resolves.toMatch(/^OK \(\d+ms\)$/);
    const schema = await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo);
    const users = table(schema, "integration_users");
    const posts = table(schema, "integration_posts");
    const updatedAt = users.columns.find(column => column.name === "updated_at");
    const role = users.columns.find(column => column.name === "role");

    expect(users.comment).toBe("DB Client integration users");
    expect(updatedAt?.full_type).toBe("timestamp(3)");
    expect(role?.enum_values).toBe("enum('member','admin')");
    expect(users.indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "integration_users_name_key", is_unique: true }),
    ]));
    expect(posts.foreign_keys).toEqual(expect.arrayContaining([
      expect.objectContaining({ column: "user_id", ref_table: "integration_users", on_delete: "CASCADE" }),
    ]));

    const statements = buildStructureStatements("mysql", users, {
      columnName: "updated_at",
      column: { name: "updated_at", type: "TIMESTAMP(3)", is_nullable: false, column_default: "CURRENT_TIMESTAMP" },
    }, schema);
    for (const statement of statements) await mysqlClient.query(statement);
  });

  describe("saving a MySQL column that has a foreign key", () => {
    const tables = ["integration_fk_child", "integration_fk_renamed", "integration_fk_pair", "integration_fk_other", "integration_fk_parent", "integration_fk_empty", "integration_fk_plain"];
    const dropTables = async () => { for (const name of tables) await mysqlClient.query(`DROP TABLE IF EXISTS ${name}`); };
    const read = async (name = "integration_fk_child") => table(await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo), name);
    /** Saves the column like the panel, which always sends the foreign key along. */
    const save = async (change: Record<string, unknown>, { tableName = "integration_fk_child", nextTable = tableName, comment = "" } = {}) => {
      const current = await read(tableName);
      const { column: columnName, ...foreignKey } = current.foreign_keys!.find(key => key.column === "parent_id")!;
      const patch = {
        tableName: nextTable,
        columnName,
        column: { name: "parent_id", type: "int", is_nullable: false, comment },
        foreignKey: { enabled: true, ...foreignKey, ...change },
      };
      const statements = buildStructureStatements("mysql", current, patch, await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo));
      for (const sql of statements) await mysqlClient.execute(sql);
    };

    beforeEach(async () => {
      await dropTables();
      for (const sql of [
        "CREATE TABLE integration_fk_parent (id INT PRIMARY KEY, team_id INT NOT NULL, KEY team_idx (team_id, id))",
        "CREATE TABLE integration_fk_empty (id INT PRIMARY KEY)",
        "CREATE TABLE integration_fk_plain (id INT)",
        "CREATE TABLE integration_fk_child (id INT PRIMARY KEY, parent_id INT NOT NULL, CONSTRAINT child_fk FOREIGN KEY (parent_id) REFERENCES integration_fk_parent (id))",
        "INSERT INTO integration_fk_parent VALUES (1, 7)",
        "INSERT INTO integration_fk_child VALUES (1, 1)",
      ]) await mysqlClient.query(sql);
    });
    afterAll(dropTables);

    it.each(["child_fk", "CHILD_FK", "child_new_fk"])("keeps the old one when MySQL refuses the new one, named %s", async constraint_name => {
      const before = await read();
      for (const [change, code] of [
        [{ ref_table: "integration_fk_empty" }, "ER_NO_REFERENCED_ROW_2"],
        [{ ref_table: "integration_fk_plain" }, "ER_FK_NO_INDEX_PARENT"],
        [{ on_delete: "SET NULL" }, "ER_FK_COLUMN_NOT_NULL"],
      ] as const) {
        await expect(save({ constraint_name, ...change })).rejects.toMatchObject({ code });
        expect(await read()).toEqual(before);
      }
      await expect(mysqlClient.query("INSERT INTO integration_fk_child VALUES (2, 99)")).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    });

    it.each(["child_fk", "CHILD_FK", "child_new_fk"])("replaces it with one named %s", async constraint_name => {
      // Foreign key names are unique per database, so the temporary name must not be one that another table uses.
      await mysqlClient.query("CREATE TABLE integration_fk_other (parent_id INT, CONSTRAINT child_fk_tmp1 FOREIGN KEY (parent_id) REFERENCES integration_fk_parent (id))");
      await save({ constraint_name, on_delete: "CASCADE" });
      const saved = await read();
      expect(saved.foreign_keys).toEqual([
        { column: "parent_id", ref_table: "integration_fk_parent", ref_column: "id", constraint_name, on_delete: "CASCADE", on_update: "NO ACTION" },
      ]);
      expect(saved.indexes!.filter(index => !index.is_primary)).toMatchObject([{ column_name: "parent_id" }]);
      await mysqlClient.query("DELETE FROM integration_fk_parent");
      expect((await mysqlClient.query("SELECT * FROM integration_fk_child"))[0]).toEqual([]);
    });

    it("does not touch one that did not change", async () => {
      await mysqlClient.query(`CREATE TABLE integration_fk_pair (team_id INT NOT NULL, parent_id INT NOT NULL,
        CONSTRAINT pair_fk FOREIGN KEY (team_id, parent_id) REFERENCES integration_fk_parent (team_id, id))`);
      const pair = await read("integration_fk_pair");
      await save({}, { tableName: "integration_fk_pair", comment: "saved" });
      const savedPair = await read("integration_fk_pair");
      expect(savedPair.columns.find(column => column.name === "parent_id")).toMatchObject({ comment: "saved" });
      expect(savedPair.foreign_keys).toEqual(pair.foreign_keys);
      // The panel shows one column of it, so a change there must not turn it into a key over that column alone.
      await expect(save({ on_delete: "CASCADE" }, { tableName: "integration_fk_pair" })).rejects.toThrow("covers several columns");
      expect(await read("integration_fk_pair")).toEqual(savedPair);

      // MySQL renames a foreign key that it named itself together with the table.
      await mysqlClient.query("ALTER TABLE integration_fk_child DROP FOREIGN KEY child_fk, ADD FOREIGN KEY (parent_id) REFERENCES integration_fk_parent (id)");
      await save({}, { nextTable: "integration_fk_renamed" });
      expect((await read("integration_fk_renamed")).foreign_keys).toMatchObject([{ constraint_name: "integration_fk_renamed_ibfk_1", ref_table: "integration_fk_parent" }]);
    });
  });

  // BUG-192: both databases have a table with this name, so a key that loses its database moves to the wrong one.
  describe("a MySQL foreign key to another database", () => {
    const other = "dbclient_test_other";
    const target = { column: "user_id", ref_schema: other, ref_table: `${other}.integration_fk_users`, ref_column: "id", constraint_name: "outside_fk", on_delete: "NO ACTION", on_update: "NO ACTION" };
    let root: mysql.Connection;
    const dropTables = async () => { for (const name of ["integration_fk_outside", "integration_fk_users"]) await mysqlClient.query(`DROP TABLE IF EXISTS ${name}`); };
    const read = async () => table(await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo), "integration_fk_outside");
    const save = async (change: Record<string, unknown>, comment = "") => {
      const { column: columnName, ref_schema: _, ...foreignKey } = target;
      const patch = { columnName, column: { name: columnName, type: "int", is_nullable: true, comment }, foreignKey: { enabled: true, ...foreignKey, ...change } };
      for (const sql of buildStructureStatements("mysql", await read(), patch, await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo))) await mysqlClient.execute(sql);
    };

    beforeAll(async () => {
      // The test user may only use its own database.
      root = await mysql.createConnection({ host: mysqlInfo.host, port: mysqlInfo.port, user: "root", password: process.env.DB_CLIENT_MYSQL_ROOT_PASSWORD ?? "erdbpro_root_test" });
      await root.query(`CREATE DATABASE IF NOT EXISTS ${other}`);
      await root.query(`GRANT ALL ON ${other}.* TO '${mysqlInfo.user}'@'%'`);
    });
    beforeEach(async () => {
      await dropTables();
      for (const sql of [
        `DROP TABLE IF EXISTS ${other}.integration_fk_users`,
        `CREATE TABLE ${other}.integration_fk_users (id INT PRIMARY KEY)`,
        "CREATE TABLE integration_fk_users (id INT PRIMARY KEY)",
        `CREATE TABLE integration_fk_outside (id INT PRIMARY KEY, user_id INT, CONSTRAINT outside_fk FOREIGN KEY (user_id) REFERENCES ${other}.integration_fk_users (id))`,
        `INSERT INTO ${other}.integration_fk_users VALUES (1), (2)`,
        "INSERT INTO integration_fk_users VALUES (1)",
        "INSERT INTO integration_fk_outside VALUES (1, 1)",
      ]) await mysqlClient.query(sql);
    });
    afterAll(async () => {
      await dropTables();
      await root?.query(`DROP DATABASE IF EXISTS ${other}`);
      await root?.end();
    });

    it("is read with the name of that database", async () => {
      expect((await read()).foreign_keys).toEqual([target]);
    });

    it.each([
      [{ on_delete: "CASCADE" }], [{ on_update: "CASCADE" }], [{ constraint_name: "outside_new_fk" }],
    ])("stays there when %o is saved", async change => {
      await save(change);
      expect((await read()).foreign_keys).toEqual([{ ...target, ...change }]);
      await mysqlClient.query("INSERT INTO integration_fk_outside VALUES (2, 2)");
    });

    it("does not stop its column from being saved without a local table of that name", async () => {
      await mysqlClient.query("DROP TABLE integration_fk_users");
      await save({}, "saved");
      const saved = await read();
      expect(saved.columns.find(column => column.name === "user_id")).toMatchObject({ comment: "saved" });
      expect(saved.foreign_keys).toEqual([target]);
    });
  });

  it("executes MySQL record helpers against the real driver", async () => {
    const insert = buildRecordInsert("mysql", { name: "Bob", role: "admin", active: 1 }, allowedColumns);
    const [inserted] = await mysqlClient.query(`INSERT INTO integration_users${insert.sql}`, insert.params);
    const id = (inserted as mysql.ResultSetHeader).insertId;
    const update = buildRecordUpdate("mysql", { role: "member" }, { id }, allowedColumns);
    await mysqlClient.query(`UPDATE integration_users${update.sql}`, update.params);
    const filter = buildRecordWhere("mysql", [{ enabled: true, column: "name", operator: "CONTAINS", value: "ob" }], allowedColumns);
    const [selected] = await mysqlClient.query(`SELECT name, role FROM integration_users${filter.sql}`, filter.params);
    expect(selected).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Bob", role: "member" })]));
    const deletion = buildRecordDelete("mysql", { id }, allowedColumns);
    await mysqlClient.query(`DELETE FROM integration_users${deletion.sql}`, deletion.params);
  });

  it.each(["default", "NO_BACKSLASH_ESCAPES"])("stores comments and defaults exactly as typed on MySQL (sql_mode %s)", async mode => {
    const [[{ initialMode }]] = await mysqlClient.query("SELECT @@SESSION.sql_mode AS initialMode") as any;
    const sqlMode = mode === "default" ? initialMode : `${initialMode},${mode}`;
    const run = async (tableSchema: any, patch: Parameters<typeof buildStructureStatements>[2], schema: TableSchema[] = []) => {
      for (const sql of buildStructureStatements("mysql", tableSchema, patch, schema, sqlMode)) await mysqlClient.execute(sql);
      return table(await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo), "integration_texts");
    };
    await mysqlClient.query("SET SESSION sql_mode = ?", [sqlMode]);
    try {
      for (const text of ["C:\\new", "C:\\new\\", "\\'", "it's", "x\\', DROP COLUMN secret -- ", "two\nlines"]) {
        await mysqlClient.query("DROP TABLE IF EXISTS integration_texts");
        const quoted = `'${text.replace(/'/g, "''")}'`;
        const title = { name: "title", type: "varchar(60)", is_nullable: false, column_default: quoted, comment: text };
        const created = await run({}, { createTable: { name: "integration_texts", comment: text, column: title } });
        expect(created).toMatchObject({ comment: text, columns: [{ name: "title", comment: text, column_default: text }] });

        const added = await run(created, { columnName: "__new__", column: { ...title, name: "secret" } });
        const edited = await run(added, { tableComment: text, columnName: "title", column: title });
        expect(edited.comment).toBe(text);
        expect(edited.columns).toHaveLength(2);
        for (const column of edited.columns) expect(column).toMatchObject({ comment: text, column_default: text });
      }
    } finally {
      await mysqlClient.query("SET SESSION sql_mode = ?", [initialMode]);
      await mysqlClient.query("DROP TABLE IF EXISTS integration_texts");
    }
  });

  describe("defaults of MySQL columns", () => {
    const read = async () => table(await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo), "integration_defaults");
    const columnOf = (current: TableSchema) => current.columns.find(column => column.name === "a")!;
    // Saves the column with the values the panel fills in for it, like `useStructureEditor` does.
    const save = async (change: { type?: string; shownDefault?: string; comment?: string }) => {
      const current = await read();
      const column = columnOf(current);
      const type = change.type ?? column.full_type!;
      const shown = change.shownDefault ?? editableTextColumnDefault(column.column_default ?? "");
      const [[{ sqlMode }]] = await mysqlClient.query("SELECT @@SESSION.sql_mode AS sqlMode") as any;
      const statements = buildStructureStatements("mysql", current, { columnName: "a", column: {
        name: "a", type, is_nullable: column.is_nullable, column_default: columnDefaultPatch(column, type, shown), extra: column.extra, comment: change.comment ?? column.comment,
      } }, [current], sqlMode);
      for (const sql of statements) await mysqlClient.execute(sql);
    };
    const create = async (definition: string) => {
      await mysqlClient.query("DROP TABLE IF EXISTS integration_defaults");
      await mysqlClient.query(`CREATE TABLE integration_defaults (id INT PRIMARY KEY, a ${definition})`);
    };
    const definition = async () => String(((await mysqlClient.query("SHOW CREATE TABLE integration_defaults"))[0] as any[])[0]["Create Table"]).match(/`a` [^\n]*/)![0];
    const inserted = async () => {
      await mysqlClient.query("INSERT INTO integration_defaults (id) VALUES (1)");
      return ((await mysqlClient.query("SELECT a FROM integration_defaults"))[0] as any[])[0].a;
    };

    afterAll(async () => { await mysqlClient.query("DROP TABLE IF EXISTS integration_defaults"); });

    it.each([
      "TEXT NOT NULL DEFAULT ('member')", "TEXT DEFAULT ('')", "TEXT DEFAULT ('é€😀')", "TEXT DEFAULT ('two\nlines')", "TEXT DEFAULT (NULL)", "TEXT DEFAULT (5)", "TEXT DEFAULT (_latin1'abc')",
      "TEXT DEFAULT (CONCAT('a', UPPER('b')))", "VARCHAR(80) DEFAULT (UUID())", "VARCHAR(80) DEFAULT 'uuid()'", "VARCHAR(80) DEFAULT ('member')", "ENUM('a','b') DEFAULT ('b')",
      "JSON DEFAULT (JSON_ARRAY())", "JSON DEFAULT ('{\"a\": 1}')", "BLOB DEFAULT ('x')", "INT DEFAULT (1 + 2)", "DATE DEFAULT (CURRENT_DATE)", "DATETIME DEFAULT (NOW() + INTERVAL 1 DAY)",
      "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP", "TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)", "DATETIME DEFAULT (NOW())",
      "VARCHAR(80) NOT NULL DEFAULT ''", "VARCHAR(80) DEFAULT 'NULL'", "VARCHAR(80) DEFAULT 'é€'", "VARCHAR(80)", "INT NOT NULL DEFAULT 5", "DECIMAL(5,2) DEFAULT -1.5", "BIT(3) DEFAULT b'101'",
      "BINARY(3) DEFAULT 'ab'", "VARBINARY(8) DEFAULT ''", "ENUM('a','b') NOT NULL DEFAULT 'a'", "DATE DEFAULT '2026-12-25'",
    ])("stays the same when only the comment changes: %s", async column => {
      await create(column);
      const before = await definition();
      await save({ comment: "saved" });
      expect(await definition()).toBe(before.replace(/,?$/, " COMMENT 'saved',"));
      await save({ comment: "" });
      expect(await definition()).toBe(before);
    });

    it.each(["default", "NO_BACKSLASH_ESCAPES"])("shows the text of a TEXT column and keeps it (sql_mode %s)", async mode => {
      const [[{ initialMode }]] = await mysqlClient.query("SELECT @@SESSION.sql_mode AS initialMode") as any;
      const isDefault = mode === "default";
      await mysqlClient.query("SET SESSION sql_mode = ?", [isDefault ? initialMode : `${initialMode},${mode}`]);
      const quoted = (text: string) => isDefault ? mysqlClient.escape(text) : `'${text.replace(/'/g, "''")}'`;
      try {
        // With NO_BACKSLASH_ESCAPES, MySQL refuses every expression that holds a quote.
        for (const text of ["member", "C:\\new", "C:\\", 'say "hi"', "ctrl\x1az", "é€😀", "uuid()", ...(isDefault ? ["it's", "\\'", "_utf8mb4'a'"] : [])]) {
          await create(`TEXT DEFAULT (${quoted(text)})`);
          expect(columnOf(await read()).column_default).toBe(text);
          const before = await definition();
          await save({ comment: "saved" });
          expect(await definition(), text).toBe(before.replace(/,?$/, " COMMENT 'saved',"));
        }
      } finally {
        await mysqlClient.query("SET SESSION sql_mode = ?", [initialMode]);
      }
    });

    it("changes to what the user enters, also together with the type", async () => {
      await create("TEXT NOT NULL DEFAULT ('member')");
      await save({ shownDefault: "it's C:\\new" });
      expect(columnOf(await read()).column_default).toBe("it's C:\\new");
      await save({ type: "varchar(40)" });
      expect(await inserted()).toBe("it's C:\\new");

      await create("VARCHAR(20) NOT NULL DEFAULT 'member'");
      await save({ type: "text" });
      expect(await inserted()).toBe("member");

      // The panel shows an empty default as none. It means nothing to a number, so it goes when the type changes to one.
      for (const type of ["VARCHAR(20) DEFAULT ''", "TEXT DEFAULT ('')"]) {
        await create(type);
        await save({ type: "varchar(40)" });
        expect(columnOf(await read()).column_default).toBe("");
        await save({ type: "int" });
        expect(columnOf(await read())).toMatchObject({ type: "int", column_default: null });
      }

      await create("VARCHAR(36) DEFAULT (UUID())");
      await save({ type: "varchar(64)" });
      expect(await inserted()).toMatch(/^[0-9a-f]{8}-/);
      await save({ shownDefault: "" });
      expect(columnOf(await read()).column_default).toBeNull();
    });

    it("does not make a column with an expression a generated one", async () => {
      await create("TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, b TEXT DEFAULT ('member'), c INT GENERATED ALWAYS AS (id + 1) VIRTUAL, d INT GENERATED ALWAYS AS (id + 1) STORED");
      const { columns } = await read();
      expect(Object.fromEntries(columns.map(column => [column.name, Boolean(column.is_generated)]))).toEqual({ id: false, a: false, b: false, c: true, d: true });
      const byName = new Map<string, any>(columns.map(column => [column.name, column]));
      expect(validateRecordValues("mysql", { a: "2026-12-25 10:00:00", b: "admin" }, byName)).toEqual({ a: "2026-12-25 10:00:00", b: "admin" });
      expect(() => validateRecordValues("mysql", { c: 1 }, byName)).toThrow("Generated column");
    });
  });

  // With NO_BACKSLASH_ESCAPES, MySQL reads its own stored checks wrong: it refuses one that holds a quote and enforces
  // another text for one that holds a backslash. There the test only asks that the stored check does not change.
  it.each(["default", "NO_BACKSLASH_ESCAPES"])("saves a check again without changing it on MySQL (sql_mode %s)", async mode => {
    const [[{ initialMode }]] = await mysqlClient.query("SELECT @@SESSION.sql_mode AS initialMode") as any;
    const isDefault = mode === "default";
    await mysqlClient.query("SET SESSION sql_mode = ?", [isDefault ? initialMode : `${initialMode},${mode}`]);
    const read = async () => table(await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo), "integration_checks");
    const stored = async () => (await mysqlClient.query("SELECT CHECK_CLAUSE AS clause FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()") as any)[0];
    try {
      for (const text of ["a", "C:\\new", "C:\\", "two\nlines", "ctrl\x1az", "é€😀", 'say "hi"', ...(isDefault ? ["it's"] : [])]) {
        await mysqlClient.query("DROP TABLE IF EXISTS integration_checks");
        await mysqlClient.query(`CREATE TABLE integration_checks (label VARCHAR(60), CONSTRAINT chk_0 CHECK (label <> ${isDefault ? mysqlClient.escape(text) : `'${text}'`}))`);
        const before = await stored();
        for (const [from, to] of [["chk_0", "chk_1"], ["chk_1", "chk_1"], ["chk_1", "chk_2"]]) {
          const current = await read();
          for (const sql of buildConstraintStatements("mysql", current, { checkName: from, check: { name: to, expression: current.checks![0].expression } })) await mysqlClient.execute(sql);
        }
        expect((await read()).checks).toMatchObject([{ name: "chk_2" }]);
        expect(await stored(), text).toEqual(before);
        if (isDefault) await expect(mysqlClient.query("INSERT INTO integration_checks VALUES (?)", [text])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      }
    } finally {
      await mysqlClient.query("SET SESSION sql_mode = ?", [initialMode]);
      await mysqlClient.query("DROP TABLE IF EXISTS integration_checks");
    }
  });

  it("keeps the old check and the old index when MySQL refuses the new one", async () => {
    await mysqlClient.query("DROP TABLE IF EXISTS integration_checks");
    await mysqlClient.query("CREATE TABLE integration_checks (n INT, label VARCHAR(20), KEY label_idx (label), CONSTRAINT chk_n CHECK (n > 0))");
    await mysqlClient.query("INSERT INTO integration_checks VALUES (1, 'a'), (2, 'a')");
    const read = async () => table(await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo), "integration_checks");
    const save = async (statements: string[]) => { for (const sql of statements) await mysqlClient.execute(sql); };
    try {
      const before = await read();
      for (const [expression, error] of [["n > ", "ER_PARSE_ERROR"], ["missing > 0", "ER_BAD_FIELD_ERROR"], ["n > 1", "ER_CHECK_CONSTRAINT_VIOLATED"]]) {
        await expect(save(buildConstraintStatements("mysql", before, { checkName: "chk_n", check: { name: "chk_n", expression } }))).rejects.toMatchObject({ code: error });
        expect((await read()).checks).toEqual([{ name: "chk_n", expression: "(`n` > 0)" }]);
      }
      const unique = { name: "label_key", columns: ["label"], is_unique: true, algorithm: "btree" };
      await expect(save(buildIndexStatements("mysql", before, { indexName: "label_idx", index: unique }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
      expect((await read()).indexes).toEqual(before.indexes);

      await save(buildIndexStatements("mysql", before, { indexName: "label_idx", index: { ...unique, columns: ["label", "n"] } }));
      expect((await read()).indexes).toEqual([{ name: "label_key", algorithm: "BTREE", is_unique: true, is_primary: false, column_name: "label,n" }]);
    } finally {
      await mysqlClient.query("DROP TABLE IF EXISTS integration_checks");
    }
  });

  // NULL, empty string, DEFAULT, boolean, generated and primary-key columns must stay distinct end to end.
  const cellColumns = (schema: TableSchema[]) => new Map<string, any>(table(schema, "integration_cells").columns.map(column => [column.name, column]));
  const cellColumnNames = new Set(["id", "label", "tag", "active", "code"]);

  it("keeps NULL, empty string, DEFAULT, boolean, generated and primary-key cells distinct on PostgreSQL", async () => {
    await pgClient.query(`
      DROP TABLE IF EXISTS integration_cells;
      CREATE TABLE integration_cells (
        id BIGSERIAL PRIMARY KEY,
        label VARCHAR(40),
        tag VARCHAR(20) DEFAULT 'none',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        code TEXT GENERATED ALWAYS AS (upper(label)) STORED
      )`);
    try {
      const columns = cellColumns(await postgresqlConnector.fetchSchema(pgClient, pgInfo));
      const one = async () => (await pgClient.query("SELECT label, tag, active, code FROM integration_cells WHERE id = 1")).rows[0];
      await pgClient.query("INSERT INTO integration_cells (id) VALUES (1)");
      expect(await one()).toEqual({ label: null, tag: "none", active: true, code: null });

      const update = async (values: Record<string, any>, defaults: string[] = []) => {
        const checked = validateRecordValues("postgresql", values, columns);
        const built = buildRecordUpdate("postgresql", checked, { id: 1 }, cellColumnNames, validateDefaultColumns(defaults, columns, values));
        await pgClient.query(`UPDATE integration_cells${built.sql}`, built.params);
      };
      await update({ label: "" });
      expect(await one()).toMatchObject({ label: "", code: "" });
      await update({ label: null });
      expect(await one()).toMatchObject({ label: null, code: null });
      await update({ tag: "custom" });
      await update({}, ["tag"]);
      expect((await one()).tag).toBe("none");
      await update({ active: 0 });
      expect((await one()).active).toBe(false);

      expect(() => validateRecordValues("postgresql", { code: "X" }, columns)).toThrow("Generated column");
      expect(() => validateRecordValues("postgresql", { id: 9 }, columns)).toThrow("Primary key");
      expect(() => validateDefaultColumns(["code"], columns)).toThrow("Generated column");
      expect(() => validateDefaultColumns(["id"], columns)).toThrow("Primary key");
      expect(() => validateRecordValues("postgresql", { active: true }, columns)).toThrow("0 or 1");
    } finally {
      await pgClient.query("DROP TABLE IF EXISTS integration_cells");
    }
  });

  it("keeps NULL, empty string, DEFAULT, boolean, generated and primary-key cells distinct on MySQL", async () => {
    await mysqlClient.query("DROP TABLE IF EXISTS integration_cells");
    await mysqlClient.query(`
      CREATE TABLE integration_cells (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        label VARCHAR(40) NULL,
        tag VARCHAR(20) NULL DEFAULT 'none',
        active TINYINT(1) NOT NULL DEFAULT 1,
        code VARCHAR(40) GENERATED ALWAYS AS (UPPER(label)) STORED
      )`);
    try {
      const columns = cellColumns(await mysqlConnector.fetchSchema(mysqlClient, mysqlInfo));
      const one = async () => ((await mysqlClient.query("SELECT label, tag, active, code FROM integration_cells WHERE id = 1"))[0] as any[])[0];
      await mysqlClient.query("INSERT INTO integration_cells (id) VALUES (1)");
      expect(await one()).toEqual({ label: null, tag: "none", active: 1, code: null });

      const update = async (values: Record<string, any>, defaults: string[] = []) => {
        const checked = validateRecordValues("mysql", values, columns);
        const built = buildRecordUpdate("mysql", checked, { id: 1 }, cellColumnNames, validateDefaultColumns(defaults, columns, values));
        await mysqlClient.query(`UPDATE integration_cells${built.sql}`, built.params);
      };
      await update({ label: "" });
      expect(await one()).toMatchObject({ label: "", code: "" });
      await update({ label: null });
      expect(await one()).toMatchObject({ label: null, code: null });
      await update({ tag: "custom" });
      await update({}, ["tag"]);
      expect((await one()).tag).toBe("none");
      await update({ active: 0 });
      expect((await one()).active).toBe(0);

      expect(() => validateRecordValues("mysql", { code: "X" }, columns)).toThrow("Generated column");
      expect(() => validateRecordValues("mysql", { id: 9 }, columns)).toThrow("Primary key");
      expect(() => validateDefaultColumns(["code"], columns)).toThrow("Generated column");
      expect(() => validateDefaultColumns(["id"], columns)).toThrow("Primary key");
      expect(() => validateRecordValues("mysql", { active: 2 }, columns)).toThrow("0 or 1");
    } finally {
      await mysqlClient.query("DROP TABLE IF EXISTS integration_cells");
    }
  });
});
