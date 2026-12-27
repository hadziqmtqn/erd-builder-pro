import { describe, expect, it } from "vitest";
import { mysqlConnector } from "./mysql.js";

const { raw } = String;

/** The expression the connector gives for a check that MySQL returns as `clause`. */
async function readCheck(clause: string, sqlMode = "STRICT_TRANS_TABLES") {
  const client = { execute: async () => [[{ table_name: "posts", sql_mode: sqlMode, checks: [{ name: "chk", expression: clause }] }]] };
  const [posts] = await mysqlConnector.fetchSchema(client, { type: "mysql", database: "app" });
  return posts.checks?.[0].expression;
}

// The left side is what MySQL 8.0.46 returns, the right side what SHOW CREATE TABLE prints for the same check.
describe("check constraints from MySQL", () => {
  it.each([
    ["a number", raw`(${"`n`"} > 0)`, raw`(${"`n`"} > 0)`],
    ["text", raw`(${"`s`"} <> _utf8mb4\'a\')`, raw`(${"`s`"} <> _utf8mb4'a')`],
    ["a quote", raw`(${"`s`"} <> _utf8mb4\'it\\\'s\')`, raw`(${"`s`"} <> _utf8mb4'it\'s')`],
    ["a backslash", raw`(${"`s`"} <> _utf8mb4\'C:\\\\new\')`, raw`(${"`s`"} <> _utf8mb4'C:\\new')`],
    ["a backslash at the end", raw`(${"`s`"} <> _utf8mb4\'C:\\\\\')`, raw`(${"`s`"} <> _utf8mb4'C:\\')`],
    ["a line break", raw`(${"`s`"} <> _utf8mb4\'two\\nlines\')`, raw`(${"`s`"} <> _utf8mb4'two\nlines')`],
    ["a quote in a column name", raw`(${"`it"}\'${"s`"} > 0)`, "(`it's` > 0)"],
  ])("reads %s as SQL", async (_name, clause, sql) => {
    expect(await readCheck(clause)).toBe(sql);
  });

  it("reads text outside ASCII, which MySQL returns with one character per UTF-8 byte", async () => {
    const sql = "((`s` <> _utf8mb4'é€😀') and (`größe` > 0))";
    const clause = Buffer.from(sql.replace(/'/g, "\\'"), "utf8").toString("latin1");
    expect(await readCheck(clause)).toBe(sql);
  });

  it("leaves a clause alone that a server returns as plain SQL", async () => {
    for (const sql of [raw`(${"`s`"} <> 'it\'s')`, raw`(${"`s`"} <> 'C:\\new')`, "(`s` <> 'é')", "(`s` <> 'é€')"]) {
      expect(await readCheck(sql)).toBe(sql);
    }
  });

  it("writes text without backslash escapes for a session with NO_BACKSLASH_ESCAPES", async () => {
    const mode = "STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES";
    expect(await readCheck(raw`(${"`s`"} <> _utf8mb4\'C:\\\\new\')`, mode)).toBe(raw`(${"`s`"} <> _utf8mb4'C:\new')`);
    expect(await readCheck(raw`(${"`s`"} in (_utf8mb4\'it\\\'s\',_utf8mb4\'two\\nlines\'))`, mode)).toBe("(`s` in (_utf8mb4'it''s',_utf8mb4'two\nlines'))");
    expect(await readCheck(raw`(${"`it"}\'${"s`"} <> _utf8mb4\'a\')`, mode)).toBe("(`it's` <> _utf8mb4'a')");
    expect(await readCheck(raw`(${"`s`"} <> _utf8mb4\'a\\Zb\')`, mode)).toBe("(`s` <> _utf8mb4'a\x1ab')");
  });
});

/** What the connector gives for a column that MySQL returns with this type, default and EXTRA. */
async function readColumn(type: string, column_default: string | null, extra = "", sqlMode = "STRICT_TRANS_TABLES") {
  const client = { execute: async () => [[{ table_name: "posts", sql_mode: sqlMode, columns: [{ name: "a", type, column_default, extra }] }]] };
  const [posts] = await mysqlConnector.fetchSchema(client, { type: "mysql", database: "app" });
  const { column_default: shown, default_sql, extra: shownExtra } = posts.columns[0];
  return { shown, default_sql, extra: shownExtra };
}

// The defaults are what MySQL 8.0.46 returns from information_schema.
describe("column defaults from MySQL", () => {
  it.each([
    ["text", raw`_utf8mb4\'member\'`, "member", "(_utf8mb4'member')"],
    ["text", raw`_utf8mb4\'\'`, "", "(_utf8mb4'')"],
    ["text", raw`_utf8mb4\'it\\\'s C:\\\\new\'`, raw`it's C:\new`, raw`(_utf8mb4'it\'s C:\\new')`],
    ["text", raw`_utf8mb4\'Ã©\'`, "é", "(_utf8mb4'é')"],
    ["varchar", "uuid()", "uuid()", "(uuid())"],
    ["text", raw`concat(_utf8mb4\'a\',_utf8mb4\'b\')`, "concat(_utf8mb4'a',_utf8mb4'b')", "(concat(_utf8mb4'a',_utf8mb4'b'))"],
    ["datetime", "(now() + interval 1 day)", "(now() + interval 1 day)", "((now() + interval 1 day))"],
  ])("reads the expression of a %s column: %s", async (type, value, shown, default_sql) => {
    expect(await readColumn(type, value, "DEFAULT_GENERATED")).toEqual({ shown, default_sql, extra: "" });
  });

  it.each([
    ["varchar", "", "''"],
    ["varchar", "NULL", "'NULL'"],
    ["varchar", "uuid()", "'uuid()'"],
    ["varchar", raw`it's C:\new`, raw`'it''s C:\\new'`],
    ["int", "5", "'5'"],
    ["bit", "b'101'", "b'101'"],
    ["binary", "0x6162", "0x6162"],
    ["varbinary", "", "''"],
  ])("reads the value of a %s column: %s", async (type, value, default_sql) => {
    expect(await readColumn(type, value)).toEqual({ shown: value, default_sql, extra: "" });
  });

  it("leaves no default and CURRENT_TIMESTAMP to the type of the column", async () => {
    expect(await readColumn("text", null)).toEqual({ shown: null, default_sql: undefined, extra: "" });
    expect(await readColumn("timestamp", "CURRENT_TIMESTAMP(3)", "DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3)"))
      .toEqual({ shown: "CURRENT_TIMESTAMP(3)", default_sql: undefined, extra: "on update CURRENT_TIMESTAMP(3)" });
    expect(await readColumn("int", null, "auto_increment")).toMatchObject({ extra: "auto_increment" });
  });

  it("writes a default without backslash escapes for a session with NO_BACKSLASH_ESCAPES", async () => {
    const mode = "STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES";
    expect(await readColumn("text", raw`_utf8mb4\'C:\\\\new\'`, "DEFAULT_GENERATED", mode)).toEqual({ shown: raw`C:\new`, default_sql: raw`(_utf8mb4'C:\new')`, extra: "" });
    expect(await readColumn("varchar", raw`C:\new`, "", mode)).toMatchObject({ default_sql: raw`'C:\new'` });
  });
});

describe("BUG-192 foreign keys from MySQL", () => {
  it("names the other database of a key that leaves the open one", async () => {
    const key = { column: "user_id", ref_column: "id", constraint_name: "fk", on_delete: "CASCADE", on_update: "NO ACTION" };
    const client = { execute: async () => [[{ table_name: "orders", foreign_keys: [
      { ...key, ref_schema: null, ref_table: "users" },
      { ...key, ref_schema: "crm", ref_table: "users" },
    ] }]] };
    const [orders] = await mysqlConnector.fetchSchema(client, { type: "mysql", database: "shop" });
    expect(orders.foreign_keys).toEqual([{ ...key, ref_table: "users" }, { ...key, ref_schema: "crm", ref_table: "crm.users" }]);
  });
});
