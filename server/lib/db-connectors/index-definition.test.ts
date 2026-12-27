import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import type { MysqlIndexRow, PostgresqlIndexRow } from "./index-definition.js";
import { mysqlConnector } from "./mysql.js";
import { postgresqlConnector } from "./postgresql.js";
import { sqliteConnector } from "./sqlite.js";

/** What the connector gives for an index of `users (email, status, …)` that PostgreSQL returns with these fields. */
async function readPostgresql(fields: Partial<PostgresqlIndexRow>) {
  const row = { name: "i", algorithm: "btree", is_unique: true, is_primary: false, columns: ["email"], columns_sql: "email", options: null, constraint_sql: null, constraint_rule: null, ...fields };
  const client = { query: async () => ({ rows: [{ table_name: "users", table_schema: "public", indexes: [row] }] }) };
  const [users] = await postgresqlConnector.fetchSchema(client, { type: "postgresql", database: "app" });
  return users.indexes![0];
}

// The rows are what PostgreSQL 18.7 returns.
describe("indexes from PostgreSQL", () => {
  const start = "CREATE UNIQUE INDEX i ON public.users USING btree ";
  const included = { columns: ["email", "status"], columns_sql: "email, status" };

  it.each<[string, string, Partial<PostgresqlIndexRow>?]>([
    ["an expression next to a column", "(email, lower(status))"],
    ["only an expression", "(lower(status))", { columns: null, columns_sql: null }],
    ["a WHERE rule", "(email) WHERE (status = 'active'::text)"],
    ["INCLUDE columns", "(email) INCLUDE (status)", included],
    ["an order", "(email DESC NULLS LAST, status)", included],
    ["an operator class", "(email text_pattern_ops)"],
    ["a collation", "(email COLLATE \"C\")"],
    ["NULLS NOT DISTINCT", "(email) NULLS NOT DISTINCT"],
    ["a storage parameter", "(email) WITH (fillfactor='70')", { options: "fillfactor=70" }],
    ["a comma in a column name", "(\"a,b\")", { columns: ["a,b"], columns_sql: "\"a,b\"" }],
  ])("keeps %s", async (_name, rule, fields) => {
    expect(await readPostgresql({ ...fields, index_sql: start + rule })).toEqual({
      name: "i", algorithm: "btree", is_unique: true, is_primary: false, column_name: rule, definition: start + rule,
    });
  });

  it("keeps the definition of a method that the form does not know", async () => {
    const index_sql = "CREATE INDEX i ON public.users USING gin (tags)";
    expect(await readPostgresql({ algorithm: "gin", is_unique: false, columns: ["tags"], columns_sql: "tags", index_sql })).toMatchObject({ column_name: "(tags)", definition: index_sql });
  });

  it.each<[string, Partial<PostgresqlIndexRow>, string?]>([
    ["UNIQUE (email) DEFERRABLE INITIALLY DEFERRED", {}],
    ["UNIQUE (email) INCLUDE (status)", included],
    ["UNIQUE (email)", { options: "fillfactor=70, deduplicate_items=off" }, "UNIQUE (email) WITH (fillfactor=70, deduplicate_items=off)"],
    ["UNIQUE (email) DEFERRABLE", { options: "fillfactor=70" }, "UNIQUE (email) WITH (fillfactor=70) DEFERRABLE"],
    ["EXCLUDE USING gist (during WITH &&) WITH (fillfactor='70') WHERE ((id > 0))", { algorithm: "gist", is_unique: false, columns: ["during"], columns_sql: "during", options: "fillfactor=70" }],
    ["PRIMARY KEY (id) INCLUDE (email)", { is_primary: true, columns: ["id", "email"], columns_sql: "id, email" }],
  ])("keeps the constraint %s", async (constraint_rule, fields, rule = constraint_rule) => {
    const constraint_sql = "ALTER TABLE public.users ADD CONSTRAINT i";
    expect(await readPostgresql({ ...fields, index_sql: "", constraint_sql, constraint_rule })).toMatchObject({ column_name: rule, definition: `${constraint_sql} ${rule}` });
  });

  it("lists the columns of an index that is nothing more", async () => {
    const plain = { name: "i", algorithm: "btree", is_unique: true, is_primary: false, column_name: "email" };
    expect(await readPostgresql({ index_sql: `${start}(email)` })).toEqual(plain);
    expect(await readPostgresql({ index_sql: `${start}(email)`, constraint_sql: "ALTER TABLE public.users ADD CONSTRAINT i", constraint_rule: "UNIQUE (email)" })).toEqual(plain);
    expect(await readPostgresql({ index_sql: `${start}("Full name", email)`, columns: ["Full name", "email"], columns_sql: "\"Full name\", email" })).toEqual({ ...plain, column_name: "Full name,email" });
    expect(await readPostgresql({ algorithm: "hash", index_sql: "CREATE INDEX i ON public.users USING hash (email)" })).toEqual({ ...plain, algorithm: "hash" });
  });

  it("makes the index of a partitioned table on its partitions too", async () => {
    expect((await readPostgresql({ index_sql: "CREATE INDEX i ON ONLY public.users USING btree (lower(email))" })).definition).toBe("CREATE INDEX i ON public.users USING btree (lower(email))");
    const named = "CREATE INDEX \"i ON ONLY x\" ON public.users USING btree (lower(email))";
    expect((await readPostgresql({ index_sql: named })).definition).toBe(named);
  });
});

const part = (position: number, column: string | null, fields = {}) => ({ position, column, expression: null, length: null, is_descending: false, ...fields });

/** What the connector gives for an index of `users` that MySQL returns with these fields. */
async function readMysql(fields: Partial<MysqlIndexRow>, sqlMode = "STRICT_TRANS_TABLES", createTable = "") {
  const row = { name: "i", algorithm: "BTREE", is_unique: false, is_primary: false, is_visible: true, comment: "", parts: [part(1, "email")], ...fields };
  const client = {
    execute: async (sql: string) => sql.startsWith("SHOW CREATE TABLE")
      ? [[{ "Create Table": createTable }]]
      : [[{ table_name: "users", sql_mode: sqlMode, indexes: [row] }]],
  };
  const [users] = await mysqlConnector.fetchSchema(client, { type: "mysql", database: "app" });
  return users.indexes![0];
}

// The rows are what MySQL 8.0.46 returns. JSON_ARRAYAGG does not keep an order.
describe("indexes from MySQL", () => {
  it.each<[string, Partial<MysqlIndexRow>, string, (string | null)[]]>([
    ["an expression next to a column", { parts: [part(2, null, { expression: "lower(`status`)" }), part(1, "email")] }, "(`email`, (lower(`status`)))", ["email", null]],
    ["the text in an expression", { parts: [part(1, null, { expression: String.raw`concat(${"`status`"},_utf8mb4\'it\\\'s\')` })] }, String.raw`((concat(${"`status`"},_utf8mb4'it\'s')))`, [null]],
    ["the length of a prefix", { parts: [part(1, "email", { length: 10 }), part(2, "status")] }, "(`email`(10), `status`)", ["email", "status"]],
    ["an order", { parts: [part(1, "email", { length: 5, is_descending: true }), part(2, null, { expression: "lower(`status`)", is_descending: true })] }, "(`email`(5) DESC, (lower(`status`)) DESC)", ["email", null]],
    ["a comment and INVISIBLE", { comment: "it's C:\\new", is_visible: false }, "(`email`) COMMENT 'it''s C:\\\\new' INVISIBLE", ["email"]],
    ["a comma in a column name", { parts: [part(1, "a,b")] }, "(`a,b`)", ["a,b"]],
  ])("keeps %s", async (_name, fields, rule, columns) => {
    expect(await readMysql(fields)).toEqual({
      name: "i", algorithm: "BTREE", is_unique: false, is_primary: false, column_name: rule, columns, definition: `CREATE INDEX \`i\` USING BTREE ON \`users\` ${rule}`,
    });
  });

  it("keeps the kind of an index", async () => {
    expect(await readMysql({ is_unique: true, parts: [part(1, "email", { length: 3 })] })).toMatchObject({ definition: "CREATE UNIQUE INDEX `i` USING BTREE ON `users` (`email`(3))" });
    expect(await readMysql({ algorithm: "HASH", parts: [part(1, "email", { length: 3, is_descending: null })] })).toMatchObject({ definition: "CREATE INDEX `i` USING HASH ON `users` (`email`(3))" });
    expect(await readMysql({ algorithm: "SPATIAL", parts: [part(1, "place", { length: 32 })] })).toMatchObject({ definition: "CREATE SPATIAL INDEX `i` ON `users` (`place`)" });
    expect(await readMysql({ name: "PRIMARY", is_unique: true, is_primary: true, parts: [part(1, "email", { length: 3 })] })).toMatchObject({ definition: "ALTER TABLE `users` ADD PRIMARY KEY USING BTREE (`email`(3))" });
  });

  it("asks SHOW CREATE TABLE for the parser of a FULLTEXT index", async () => {
    const words = { algorithm: "FULLTEXT", parts: [part(1, "email", { is_descending: null })] };
    const createTable = "CREATE TABLE `users` (\n  `email` varchar(255) DEFAULT NULL,\n  FULLTEXT KEY `i` (`email`) COMMENT 'WITH PARSER `x`' /*!50100 WITH PARSER `ngram` */ \n) ENGINE=InnoDB";
    expect(await readMysql(words, "", createTable)).toMatchObject({ column_name: "(`email`) WITH PARSER `ngram`", definition: "CREATE FULLTEXT INDEX `i` ON `users` (`email`) WITH PARSER `ngram`" });
    expect(await readMysql(words, "", createTable.replace("/*!50100 WITH PARSER `ngram` */ ", ""))).toMatchObject({ definition: "CREATE FULLTEXT INDEX `i` ON `users` (`email`)" });
  });

  it("writes texts without backslash escapes for a session with NO_BACKSLASH_ESCAPES", async () => {
    expect(await readMysql({ comment: "C:\\new" }, "STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES")).toMatchObject({ column_name: "(`email`) COMMENT 'C:\\new'" });
  });

  it("lists the columns of an index that is nothing more, in their order", async () => {
    expect(await readMysql({ parts: [part(2, "email"), part(1, "status")] })).toEqual({ name: "i", algorithm: "BTREE", is_unique: false, is_primary: false, column_name: "status,email" });
    expect(await readMysql({ algorithm: "HASH", parts: [part(1, "email", { is_descending: null })] })).toEqual({ name: "i", algorithm: "HASH", is_unique: false, is_primary: false, column_name: "email" });
  });
});

describe("indexes from SQLite", () => {
  /** What the connector gives for the only index of `users`. */
  async function readSqlite(index: string, unique = "") {
    const db = new (await initSqlJs()).Database();
    db.run(`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, status TEXT COLLATE NOCASE, "a,b" TEXT${unique}); ${index}`);
    const [users] = await sqliteConnector.fetchSchema(db, { type: "sqlite", database: "" });
    db.close();
    return users.indexes![0];
  }

  it.each([
    ["CREATE UNIQUE INDEX i ON users (email, lower(status))", "(email, lower(status))"],
    ["CREATE INDEX i ON users (lower(status))", "(lower(status))"],
    ["CREATE UNIQUE INDEX i ON users (email) WHERE status = 'active'", "(email) WHERE status = 'active'"],
    ["CREATE INDEX i ON users(email DESC, status)", "(email DESC, status)"],
    ["CREATE INDEX i ON users (email COLLATE NOCASE)", "(email COLLATE NOCASE)"],
    ["CREATE INDEX i ON users (\"a,b\")", "(\"a,b\")"],
    ["CREATE INDEX \"i (x) on\"\n  ON [users]\n  (email || status)", "(email || status)"],
  ])("keeps the statement %s", async (definition, column_name) => {
    expect(await readSqlite(definition)).toMatchObject({ column_name, definition });
  });

  it("lists the columns of an index that is nothing more", async () => {
    expect(await readSqlite("CREATE UNIQUE INDEX i ON users (status, email)")).toEqual({ name: "i", algorithm: "BTREE", is_unique: true, is_primary: false, column_name: "status,email" });
    expect(await readSqlite("", ", UNIQUE (email, id)")).toEqual({ name: "sqlite_autoindex_users_1", algorithm: "BTREE", is_unique: true, is_primary: false, column_name: "email,id" });
  });

  it.each([
    ["UNIQUE (email COLLATE NOCASE, id)", '("email" COLLATE NOCASE, "id")'],
    ["UNIQUE (status)", '("status" COLLATE NOCASE)'],
    ["UNIQUE (email DESC, \"a,b\")", '("email" DESC, "a,b")'],
  ])("shows the rule of the table, which has no statement of its own: %s", async (rule, column_name) => {
    expect(await readSqlite("", `, ${rule}`)).toEqual({ name: "sqlite_autoindex_users_1", algorithm: "BTREE", is_unique: true, is_primary: false, column_name, definition: `UNIQUE ${column_name}` });
  });

  it("shows the rule of a primary key that has no statement", async () => {
    const db = new (await initSqlJs()).Database();
    db.run("CREATE TABLE tags (name TEXT COLLATE NOCASE PRIMARY KEY)");
    const [tags] = await sqliteConnector.fetchSchema(db, { type: "sqlite", database: "" });
    db.close();
    expect(tags.indexes).toMatchObject([{ is_primary: true, column_name: '("name" COLLATE NOCASE)', definition: 'PRIMARY KEY ("name" COLLATE NOCASE)' }]);
  });
});
