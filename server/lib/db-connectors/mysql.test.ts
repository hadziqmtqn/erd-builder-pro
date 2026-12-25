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
