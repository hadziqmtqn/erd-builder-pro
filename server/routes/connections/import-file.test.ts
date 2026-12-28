import { describe, expect, it } from "vitest";
import { MAX_SQL_IMPORT_BYTES, readImportFile } from "./structure.controller.js";

/** A file whose bytes are the characters of `text`: \xe9 is one byte. */
const bytes = (text: string) => Buffer.from(text, "latin1");
const utf8 = (text: string) => Buffer.from(text).toString("latin1");
const read = (text: string, sqlMode?: string) => readImportFile("mysql", bytes(text), sqlMode);
const CHANGES = /would change your data\. Nothing was imported/;

const COLUMNS = "`id` int NOT NULL, `body` blob, `note` text COMMENT 'one, (two)', `place` point, `doc` json, PRIMARY KEY (`id`), KEY `k` (`note`(10))";
const TABLE = `CREATE TABLE \`files\` (${COLUMNS}) ENGINE=InnoDB`;
const insert = (values: string) => `INSERT INTO \`files\` VALUES ${values}`;
/** A dump as mysqldump writes it: the CREATE TABLE is in UTF-8, the rows are in the character set of the dump. */
const dump = (charset: string, ...rows: string[]) => `/*!50503 SET NAMES ${charset} */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
${TABLE};
/*!40101 SET character_set_client = @saved_cs_client */;
LOCK TABLES \`files\` WRITE;
${rows.map(row => `${row};\n`).join("")}UNLOCK TABLES;
`;

describe("BUG-206 the bytes of an imported file", () => {
  it.each(["mysql", "postgresql", "sqlite"] as const)("sends a UTF-8 file to %s as text", type => {
    expect(readImportFile(type, Buffer.from("\ufeffINSERT INTO notes VALUES ('é漢😀\ufffd');"))).toEqual([{ sql: "INSERT INTO notes VALUES ('é漢😀\ufffd')" }]);
  });

  it.each(["postgresql", "sqlite"] as const)("refuses a file for %s that is not UTF-8", type => {
    expect(() => readImportFile(type, bytes("INSERT INTO notes VALUES ('caf\xe9');"))).toThrow(CHANGES);
  });

  it.each(["mysql", "postgresql", "sqlite"] as const)("refuses a UTF-16 file for %s with the reason", type => {
    expect(() => readImportFile(type, Buffer.from("\ufeffINSERT INTO notes VALUES (1);", "utf16le"))).toThrow("The file is not UTF-8 text");
  });

  it("counts the size of the file, not of the text it becomes", () => {
    const start = "INSERT INTO notes VALUES (_binary '";
    const file = (size: number) => Buffer.concat([bytes(start), Buffer.alloc(size - start.length - 3, 0xff), bytes("');")]);
    expect(readImportFile("mysql", file(MAX_SQL_IMPORT_BYTES))).toHaveLength(1);
    expect(() => readImportFile("mysql", file(MAX_SQL_IMPORT_BYTES + 1))).toThrow("too large");
  });

  it("keeps the bytes of values that mysqldump marks as binary", () => {
    const row = insert(`(1,_binary '\\\xe6\xffA\\0\\'',_binary '\x89;--\xa0','${utf8("é漢")}')`);
    expect(read(dump("utf8mb4", row))).toEqual([{ sql: TABLE, charset: "utf8mb4" }, { sql: row, charset: "utf8mb4" }]);
  });

  it("keeps the bytes in the binary columns of a MariaDB dump, which has no mark", () => {
    const rows = [
      insert(`(1,'\xe6\xff,(A','${utf8("é")}','\xf0?',NULL),\n(2,'\x80','b','\xff',NULL)`),
      "INSERT INTO `files` (`note`, `body`) VALUES ('a','\xe6\xff')",
    ];
    expect(read(dump("utf8mb4", ...rows)).slice(1)).toEqual(rows.map(sql => ({ sql, charset: "utf8mb4" })));
  });

  it.each([
    ["in a text column", dump("utf8mb4", insert("(1,'a','caf\xe9',NULL,NULL)"))],
    ["in a text column of a later row", dump("utf8mb4", insert("(1,'\xff','a',NULL,NULL),(2,'\xff','\xff',NULL,NULL)"))],
    ["in a text column that the column list names", dump("utf8mb4", "INSERT INTO `files` (`note`, `body`) VALUES ('\xff','a')")],
    ["in a file without a character set", "INSERT INTO `files` VALUES ('caf\xe9');"],
    ["in a table that the file does not create", insert("(1,'\xff','a')")],
    ["in a table that may have been there", `CREATE TABLE IF NOT EXISTS \`files\` (${COLUMNS}); ${insert("(1,'\xff')")}`],
    ["in a table that has changed since", `${TABLE}; ALTER TABLE \`files\` ADD COLUMN \`first\` text FIRST; ${insert("(1,'\xff')")}`],
    ["after the rows", dump("utf8mb4", insert("(1,'\xff','a',NULL,NULL) ON DUPLICATE KEY UPDATE `body` = CONCAT(1, '\xff')"))],
    ["in a function", dump("utf8mb4", insert("(1,UPPER('\xff'),'a',NULL,NULL)"))],
    ["in a name", "CREATE TABLE `caf\xe9` (`id` int);"],
    ["in a comment of a column", "CREATE TABLE `files` (`id` int COMMENT '\xe9');"],
    ["next to a mark that is part of a name", "INSERT INTO `files` SELECT a_binary '\xff';"],
  ])("refuses a value %s that is not UTF-8", (_where, sql) => {
    expect(() => read(sql)).toThrow(/Only table import SQL is supported|would change your data/);
    expect(() => read(sql)).toThrow(CHANGES);
  });

  it("does not mind other bytes in a comment", () => {
    expect(read("-- Cr\xe9\xe9\nINSERT INTO notes VALUES (1 /* \xe9 */);")).toEqual([{ sql: "INSERT INTO notes VALUES (1 /* \xe9 */)", charset: "utf8mb4" }]);
  });

  it("sends the rows of a latin1 dump as latin1", () => {
    for (const row of [insert("(1,_binary 'a','caf\xe9',NULL,NULL)"), insert("(1,'\xe6\xff','\xc3\xa9',NULL,NULL)")]) {
      expect(read(dump("latin1", row, insert("(2,'a','b',NULL,NULL)")))).toEqual([
        { sql: TABLE, charset: "utf8mb4" },
        { sql: row, charset: "latin1" },
        { sql: insert("(2,'a','b',NULL,NULL)"), charset: "utf8mb4" },
      ]);
    }
  });

  it.each(["SET NAMES 'latin1' COLLATE 'latin1_bin'", "SET CHARACTER SET latin1", "SET @@session.character_set_client = \"latin1\"", "SET @cs = 'latin1', @b = 1; SET character_set_client = @cs"])("follows %s", setting => {
    expect(read(`${setting}; INSERT INTO notes VALUES ('\xe9');`).at(-1)).toEqual({ sql: "INSERT INTO notes VALUES ('\xe9')", charset: "latin1" });
  });

  it("refuses latin1 text that MySQL would split in another way", () => {
    // In latin1, MySQL takes A0 as a space, so this is a comment up to the line end.
    expect(() => read("SET NAMES latin1; INSERT INTO notes VALUES (1) --\xa0'\n, (2) -- ';")).toThrow(CHANGES);
  });

  it.each(["latin1", "gbk"])("refuses UTF-8 text in a file that names %s, because either can be wrong", charset => {
    expect(() => read(dump(charset, insert(`(1,NULL,'${utf8("é")}',NULL,NULL)`)))).toThrow(`The file sets the character set ${charset}, but its text is UTF-8`);
    expect(read(`-- ${utf8("é")}\n${dump(charset, insert("(1,NULL,'a',NULL,NULL)"))}`)).toHaveLength(2);
  });

  it.each(["cp1251", "gbk", "sjis"])("refuses text in %s", charset => {
    expect(() => read(`SET NAMES ${charset}; INSERT INTO notes VALUES ('\xcf\xf0');`)).toThrow(`text in the character set ${charset}`);
    expect(read(`SET NAMES ${charset}; INSERT INTO notes VALUES ('a');`)).toEqual([{ sql: "INSERT INTO notes VALUES ('a')" }]);
  });

  it("reads a dump with SET NAMES binary only where the character set of a text is known", () => {
    const row = insert(`(1,_binary '\xff',_binary '${utf8("é")}',NULL,'{"a": "${utf8("é")}"}')`);
    expect(read(dump("binary", row)).at(-1)).toEqual({ sql: row, charset: "utf8mb4" });
    expect(() => read(dump("binary", insert(`(1,'\xff','${utf8("é")}',NULL,NULL)`)))).toThrow(CHANGES);
  });

  it("still refuses what may not be imported, and follows the SQL mode", () => {
    expect(() => read("INSERT INTO notes VALUES (_binary '\xff'); DROP DATABASE shop;")).toThrow("Only table import SQL is supported");
    expect(() => read("INSERT INTO notes VALUES (_binary '\xff', load_file('/etc/passwd'));")).toThrow("Unsupported SQL statement");
    const sql = String.raw`INSERT INTO notes VALUES (_binary 'ÿ\'); UPDATE users SET admin = 1; INSERT INTO notes VALUES ('C:\');`;
    expect(read(sql)).toHaveLength(1);
    expect(() => read(sql, "NO_BACKSLASH_ESCAPES")).toThrow("Only table import SQL is supported");
  });
});
