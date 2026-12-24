import { describe, expect, it } from "vitest";
import { buildCreateTableSql, buildStructureStatements } from "./structure-helpers.js";

// Reads a literal the way MySQL does, so a test sees the stored text and whether anything runs after it.
function readMySqlLiteral(sql: string, start: number, backslashEscapes = true) {
  let value = "";
  for (let i = start + 1; i < sql.length; i += 1) {
    if (backslashEscapes && sql[i] === "\\") {
      i += 1;
      value += ({ n: "\n", t: "\t", r: "\r", b: "\b", 0: "\0", Z: "\x1a" } as Record<string, string>)[sql[i]] ?? sql[i];
    } else if (sql[i] === "'" && sql[i + 1] === "'") { value += "'"; i += 1; }
    else if (sql[i] === "'") return { value, rest: sql.slice(i + 1) };
    else value += sql[i];
  }
  throw new Error(`Unterminated literal: ${sql}`);
}

function literalAfter(sql: string, marker: string, backslashEscapes = true) {
  const at = sql.indexOf(marker);
  if (at < 0) throw new Error(`"${marker}" not found: ${sql}`);
  return readMySqlLiteral(sql, at + marker.length - 1, backslashEscapes);
}

const texts = [
  "C:\\new",
  "C:\\new\\",
  "it's",
  "\\'",
  "x\\', DROP COLUMN secret -- ",
  "100\\% of \\\\server\\share's",
  "two\nlines",
];
const table = { table_name: "posts", columns: [{ name: "title", type: "varchar", full_type: "varchar(20)", is_nullable: false }] };
const column = (extra: object) => ({ name: "title", type: "varchar(20)", is_nullable: false, ...extra });
const noEscapes = "STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES";

describe("MySQL text in structure statements", () => {
  it.each(texts)("keeps the comment %j of a table", text => {
    const [edited] = buildStructureStatements("mysql", table, { tableComment: text });
    expect(literalAfter(edited, "COMMENT = '")).toEqual({ value: text, rest: "" });
    const [, created] = buildStructureStatements("mysql", {}, { createTable: { name: "posts", comment: text, column: column({}) } });
    expect(literalAfter(created, "COMMENT = '")).toEqual({ value: text, rest: "" });
    expect(literalAfter(buildCreateTableSql("mysql", { ...table, comment: text }), "COMMENT = '")).toEqual({ value: text, rest: ";" });
  });

  it.each(texts)("keeps the comment %j of a column", text => {
    const [created] = buildStructureStatements("mysql", {}, { createTable: { name: "posts", column: column({ comment: text }) } });
    expect(literalAfter(created, "COMMENT '")).toEqual({ value: text, rest: ")" });
    for (const columnName of ["title", "__new__"]) {
      const [sql] = buildStructureStatements("mysql", table, { columnName, column: column({ comment: text }) });
      expect(literalAfter(sql, "COMMENT '")).toEqual({ value: text, rest: "" });
    }
  });

  it.each(texts)("keeps the default %j of a column", text => {
    const quoted = `'${text.replace(/'/g, "''")}'`;
    const [sql] = buildStructureStatements("mysql", table, { columnName: "title", column: column({ column_default: quoted }) });
    expect(literalAfter(sql, "DEFAULT '")).toEqual({ value: text, rest: "" });
  });

  it("keeps a default that arrives without quotes", () => {
    const [sql] = buildStructureStatements("mysql", table, {
      columnName: "title",
      column: column({ type: "binary(8)", column_default: "a\\', DROP COLUMN secret --" }),
    });
    expect(literalAfter(sql, "DEFAULT '")).toEqual({ value: "a\\', DROP COLUMN secret --", rest: "" });
  });

  it.each(texts)("keeps %j when the server runs with NO_BACKSLASH_ESCAPES", text => {
    const [tableSql] = buildStructureStatements("mysql", table, { tableComment: text }, [], noEscapes);
    expect(literalAfter(tableSql, "COMMENT = '", false)).toEqual({ value: text, rest: "" });
    const [columnSql] = buildStructureStatements("mysql", table, {
      columnName: "title",
      column: column({ comment: text, column_default: `'${text.replace(/'/g, "''")}'` }),
    }, [], noEscapes);
    const defaultValue = literalAfter(columnSql, "DEFAULT '", false);
    expect(defaultValue.value).toBe(text);
    expect(literalAfter(defaultValue.rest, "COMMENT '", false)).toEqual({ value: text, rest: "" });
  });
});

describe("PostgreSQL text in structure statements", () => {
  it("leaves backslashes as they are", () => {
    const pgTable = { ...table, table_schema: "public" };
    expect(buildStructureStatements("postgresql", pgTable, { tableComment: "C:\\it's\\" })).toEqual([
      `COMMENT ON TABLE "public"."posts" IS 'C:\\it''s\\'`,
    ]);
    expect(buildStructureStatements("postgresql", pgTable, { tableComment: "" })).toEqual([
      'COMMENT ON TABLE "public"."posts" IS NULL',
    ]);
    expect(buildStructureStatements("postgresql", pgTable, {
      columnName: "title",
      column: column({ comment: "C:\\new", column_default: "'C:\\new'" }),
    })).toEqual(expect.arrayContaining([
      `ALTER TABLE "public"."posts" ALTER COLUMN "title" SET DEFAULT 'C:\\new'`,
      `COMMENT ON COLUMN "public"."posts"."title" IS 'C:\\new'`,
    ]));
    expect(buildStructureStatements("postgresql", {}, {
      createTable: { name: "posts", comment: "C:\\t", column: column({ comment: "C:\\c" }) },
    }).slice(1)).toEqual([
      `COMMENT ON TABLE "posts" IS 'C:\\t'`,
      `COMMENT ON COLUMN "posts"."title" IS 'C:\\c'`,
    ]);
  });
});
