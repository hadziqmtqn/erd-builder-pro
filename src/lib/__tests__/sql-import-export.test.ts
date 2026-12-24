import { describe, expect, it } from 'vitest';
import { generateAllTablesCode } from '../sql-generator-all';
import { parseSQLToERD } from '../sqlParser';
import { outlineErd } from './fixtures/erd-outline';

const outline = (sql: string) => outlineErd(parseSQLToERD(sql));
const exportAs = (dialect: 'mysql' | 'postgresql', sql: string) => {
  const { nodes, edges } = parseSQLToERD(sql);
  return generateAllTablesCode(dialect, nodes, edges, 'qa');
};

describe('which database wrote the SQL (BUG-144)', () => {
  const posts = "CREATE TABLE posts (id INT, title VARCHAR(50) DEFAULT 'it\\'s', body TEXT); CREATE TABLE tags (id INT);";
  const paths = "CREATE TABLE a (id INT, path TEXT DEFAULT 'C:\\', body TEXT); CREATE TABLE b (id INT);";

  it.each([
    ['a PostgreSQL mark in a comment', `-- Tables of App::Post, see "docs"\n${posts}`],
    ['a PostgreSQL mark in a text', `CREATE TABLE logs (kind VARCHAR(20) DEFAULT 'App::post');\n${posts}`],
    ['a text in double quotes', `CREATE TABLE logs (kind VARCHAR(20) DEFAULT "x");\n${posts}`],
    ['no mark, and a quote that is escaped twice', `${posts}\n${posts.replace('posts', 'drafts')}`],
  ])('reads MySQL to the end with %s', (_case, sql) => {
    const { tables } = outline(sql);
    expect(Object.keys(tables.posts.columns)).toEqual(['id', 'title', 'body']);
    expect(tables).toHaveProperty('tags');
  });

  it.each([
    ['a MySQL mark in a comment', `-- made with \`pgschema\`, not AUTO_INCREMENT\n${paths}`],
    ['no mark at all', paths],
    ['a mark after the backslash', `${paths} COMMENT ON TABLE b IS 'x';`],
  ])('reads PostgreSQL to the end with %s', (_case, sql) => {
    const { tables } = outline(sql);
    expect(Object.keys(tables.a.columns)).toEqual(['id', 'path', 'body']);
    expect(tables).toHaveProperty('b');
  });
});

describe('an SQL import that is exported again (BUG-144)', () => {
  it('leaves out a sequence default, because the export creates no sequence', () => {
    const sql = "CREATE TABLE t (id INT PRIMARY KEY, n INTEGER DEFAULT nextval('public.t_n_seq'::regclass) NOT NULL);";
    expect(outline(sql).tables.t.columns.n.default_value).toBeNull();
    expect(exportAs('postgresql', sql)).toContain('"n" INTEGER NOT NULL');
  });

  it('writes no default next to the automatic number of a primary key', () => {
    expect(exportAs('mysql', "CREATE TABLE `t` (`id` INT NOT NULL DEFAULT '0', PRIMARY KEY (`id`));")).toContain('`id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY');
    expect(exportAs('postgresql', 'CREATE TABLE t (id BIGINT DEFAULT (1)::bigint PRIMARY KEY);')).toContain('"id" BIGSERIAL NOT NULL PRIMARY KEY');
    expect(exportAs('postgresql', 'CREATE TABLE t (id UUID DEFAULT gen_random_uuid() PRIMARY KEY);')).toContain('"id" UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY');
  });

  it('leaves out the default of an array, because the ERD keeps no array types', () => {
    const { columns } = outline(`CREATE TABLE t (
      a integer[] DEFAULT '{}'::integer[] NOT NULL, b text[] DEFAULT ARRAY[]::text[], c character varying(20)[] DEFAULT '{x}',
      d timestamp with time zone[] DEFAULT '{}', e int ARRAY[4] DEFAULT '{1}', f integer DEFAULT 5);`).tables.t;
    expect(Object.values(columns).map(column => column.default_value)).toEqual([null, null, null, null, null, '5']);
  });

  it('leaves out casts to types the export does not create', () => {
    const { constraints, columns } = outline(`CREATE TABLE t (
      s public.st DEFAULT upper('a'::public.st), n numeric, d date,
      CHECK (((s <> 'b'::public.st) OR (s = ANY (ARRAY['a'::"Kind", 'c'::public.st])))),
      CHECK (((s)::text ~ '^a::b'::text) AND ((n)::numeric(10,2) > (0)::numeric)),
      CHECK (d > '2020-01-01 00:00:00'::timestamp without time zone));`).tables.t;
    expect(constraints?.map(constraint => constraint.expression)).toEqual([
      "(s <> 'b') OR (s = ANY (ARRAY['a', 'c']))",
      "((s)::text ~ '^a::b'::text) AND ((n)::numeric(10,2) > (0)::numeric)",
      "d > '2020-01-01 00:00:00'::timestamp without time zone",
    ]);
    expect(columns.s.default_value).toBe("upper('a')");
  });

  it('keeps the length of CHAR and BIT, which their default needs', () => {
    const sql = "CREATE TABLE `t` (`cur` CHAR(3) NOT NULL DEFAULT 'USD', `flags` BIT(8) DEFAULT b'101', `one` CHAR, `hash` BINARY(16));";
    expect(exportAs('mysql', sql)).toMatch(/`cur` CHAR\(3\) DEFAULT 'USD' NOT NULL,\s+`flags` BIT\(8\) DEFAULT b'101' NULL,\s+`one` CHAR NULL,\s+`hash` BINARY\(16\) NULL/);
    expect(exportAs('postgresql', sql)).toMatch(/"cur" CHAR\(3\) DEFAULT 'USD' NOT NULL,\s+"flags" BIT\(8\)/);
  });

  it('gives an index on a long text the prefix MySQL asks for', () => {
    const sql = `CREATE TABLE t (id INT PRIMARY KEY, email TEXT UNIQUE, body TEXT, url VARCHAR(2000), code VARCHAR(20) UNIQUE);
      CREATE INDEX body_idx ON t (body, code); CREATE UNIQUE INDEX url_u ON t (url);`;
    const mysql = exportAs('mysql', sql);
    expect(mysql).toContain('`email` TEXT NULL');
    expect(mysql).toContain('CREATE UNIQUE INDEX `t_email_unique` ON `t` (`email`(255));');
    expect(mysql).toContain('CREATE INDEX `body_idx` ON `t` (`body`(255), `code`);');
    expect(mysql).toContain('CREATE UNIQUE INDEX `url_u` ON `t` (`url`(255));');
    expect(mysql).toContain('`code` VARCHAR(20) NULL UNIQUE');
    expect(exportAs('postgresql', sql)).toContain('"email" TEXT NULL UNIQUE');
    expect(exportAs('postgresql', sql)).toContain('ON "t" ("body", "code");');

    const again = outline(mysql).tables.t;
    expect(again.columns.email.is_unique).toBe(true);
    expect(again.indexes?.map(index => index.name)).toEqual(['body_idx', 'url_u']);
  });

  it('writes the default of a TEXT column the way MySQL accepts, and reads it back', () => {
    const mysql = exportAs('mysql', "CREATE TABLE t (name TEXT DEFAULT 'x' NOT NULL, note TEXT DEFAULT NULL, code VARCHAR(9) DEFAULT 'y');");
    expect(mysql).toContain("`name` TEXT DEFAULT ('x') NOT NULL");
    expect(mysql).toContain('`note` TEXT DEFAULT NULL NULL');
    expect(mysql).toContain("`code` VARCHAR(9) DEFAULT 'y' NULL");
    expect(outline(mysql).tables.t.columns.name.default_value).toBe("'x'");
    const dump = "CREATE TABLE `t` (`a` TEXT DEFAULT (_utf8mb4'x'), `b` VARCHAR(36) DEFAULT (uuid()));";
    expect(Object.values(outline(dump).tables.t.columns).map(column => column.default_value)).toEqual(["'x'", '(uuid())']);
  });

  it('writes a backslash in a comment the way each reader needs it', () => {
    const mysqlDump = "CREATE TABLE `t` (`path` VARCHAR(20) COMMENT 'C:\\\\new\\\\', `tail` INT) COMMENT='D:\\\\it''s';";
    const postgresDump = "CREATE TABLE t (path VARCHAR(20), tail INT); COMMENT ON COLUMN t.path IS 'C:\\new\\'; COMMENT ON TABLE t IS 'D:\\it''s';";
    for (const sql of [mysqlDump, postgresDump]) {
      const { nodes, edges } = parseSQLToERD(sql);
      const mysql = generateAllTablesCode('mysql', nodes, edges, 'qa');
      const postgres = generateAllTablesCode('postgresql', nodes, edges, 'qa');
      expect(mysql).toContain("COMMENT 'C:\\\\new\\\\'");
      expect(mysql).toContain("COMMENT='D:\\\\it''s'");
      expect(postgres).toContain("IS 'C:\\new\\';");
      expect(generateAllTablesCode('laravel_migration', nodes, edges, 'qa')).toContain("->comment('C:\\\\new\\\\')");

      for (const exported of [mysql, postgres]) {
        const { comment, columns } = outline(exported).tables.t;
        expect([comment, columns.path.comment, Object.keys(columns)]).toEqual(["D:\\it's", 'C:\\new\\', ['path', 'tail']]);
      }
    }
  });

  it('keeps the escapes of a MySQL default in double quotes', () => {
    const sql = 'CREATE TABLE `t` (`a` VARCHAR(20) DEFAULT "C:\\\\new", `b` VARCHAR(20) DEFAULT "it\'s ""x"" \\"y\\" \\\'z", `c` INT);';
    expect(Object.values(outline(sql).tables.t.columns).map(column => column.default_value))
      .toEqual(["'C:\\\\new'", "'it''s \"x\" \\\"y\\\" \\'z'", null]);
  });

  it('gives a name a table prefix where the other database allows it only once', () => {
    const mysql = 'CREATE TABLE `a` (`status` INT, KEY `idx_status` (`status`)); CREATE TABLE `b` (`status` INT, KEY `idx_status` (`status`), KEY `a` (`status`));';
    expect(exportAs('postgresql', mysql).match(/INDEX "\w+"/g)).toEqual(['INDEX "idx_status"', 'INDEX "b_idx_status"', 'INDEX "b_a"']);
    expect(exportAs('mysql', mysql).match(/INDEX `\w+`/g)).toEqual(['INDEX `idx_status`', 'INDEX `idx_status`', 'INDEX `a`']);

    const postgres = `CREATE TABLE p (id INT PRIMARY KEY);
      CREATE TABLE a (n INT, p_id INT, CONSTRAINT ck CHECK (n > 0), CONSTRAINT fk FOREIGN KEY (p_id) REFERENCES p (id));
      CREATE TABLE b (n INT, p_id INT, CONSTRAINT ck CHECK (n > 0), CONSTRAINT fk FOREIGN KEY (p_id) REFERENCES p (id));`;
    expect(exportAs('mysql', postgres).match(/CONSTRAINT `\w+`/g)).toEqual(['CONSTRAINT `ck`', 'CONSTRAINT `b_ck`', 'CONSTRAINT `fk`', 'CONSTRAINT `b_fk`']);
    expect(exportAs('postgresql', postgres).match(/CONSTRAINT "\w+"/g)).toEqual(['CONSTRAINT "ck"', 'CONSTRAINT "ck"', 'CONSTRAINT "fk"', 'CONSTRAINT "fk"']);
  });
});
