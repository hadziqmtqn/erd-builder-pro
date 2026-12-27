import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { postgresqlConnector } from "./postgresql.js";
import type { ConnectionInfo } from "./types.js";
import { buildStructureStatements } from "../../routes/connections/structure-helpers.js";
import { columnTypeWithModifiers } from "../../../shared/db-column-types.js";
import { dbSchemaToCanvas } from "../../../src/lib/db-client-schema.js";

const suite = process.env.DB_CLIENT_INTEGRATION === "1" ? describe : describe.skip;
const info: ConnectionInfo = {
  type: "postgresql",
  host: "127.0.0.1",
  port: Number(process.env.DB_CLIENT_PG_PORT || 55432),
  user: "erdbpro_test",
  password: "erdbpro_test",
  database: "dbclient_test",
  sslMode: "disable",
};

const dropAll = "DROP SCHEMA IF EXISTS keys_a, keys_b, keys_many CASCADE";
const tables = `
  CREATE SCHEMA keys_a;
  CREATE SCHEMA keys_b;
  SET search_path = keys_a;
  CREATE TABLE users (id INT PRIMARY KEY);
  CREATE TABLE teams (id INT PRIMARY KEY);
  INSERT INTO users VALUES (1);
  INSERT INTO teams VALUES (1);

  -- A constraint name is unique per table only.
  CREATE TABLE posts (id INT PRIMARY KEY, author INT, CONSTRAINT fk_owner FOREIGN KEY (author) REFERENCES users (id));
  CREATE TABLE files (id INT PRIMARY KEY, team INT, CONSTRAINT fk_owner FOREIGN KEY (team) REFERENCES teams (id) ON DELETE CASCADE);
  INSERT INTO files VALUES (1, 1);
  CREATE TABLE profile (id INT, user_id INT, CONSTRAINT owner_link PRIMARY KEY (id));
  CREATE TABLE avatar (id INT, user_id INT PRIMARY KEY, CONSTRAINT owner_link FOREIGN KEY (id) REFERENCES users (id), CONSTRAINT owner_link_2 FOREIGN KEY (user_id) REFERENCES profile (id));

  -- Several columns, listed in another order than in the table. Both parts are unique on their own as well.
  CREATE TABLE orders (note TEXT, no INT UNIQUE, shop INT UNIQUE, PRIMARY KEY (shop, no));
  CREATE TABLE order_lines (id INT PRIMARY KEY, order_no INT, order_shop INT, CONSTRAINT lines_order FOREIGN KEY (order_shop, order_no) REFERENCES orders (shop, no) ON DELETE CASCADE ON UPDATE SET NULL);
  INSERT INTO orders VALUES ('x', 2, 1);
  INSERT INTO order_lines VALUES (1, 2, 1);

  CREATE TABLE nodes (id INT PRIMARY KEY, parent INT CONSTRAINT nodes_parent REFERENCES nodes (id) ON DELETE SET DEFAULT);
  CREATE TABLE twice (id INT PRIMARY KEY, owner INT CONSTRAINT twice_user REFERENCES users (id) CONSTRAINT twice_team REFERENCES teams (id));
  CREATE TABLE late (id INT PRIMARY KEY, owner INT);
  INSERT INTO late VALUES (1, 99);
  ALTER TABLE late ADD CONSTRAINT late_owner FOREIGN KEY (owner) REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED NOT VALID;
  CREATE TABLE big (id BIGINT PRIMARY KEY);
  CREATE TABLE small (id INT PRIMARY KEY, big_id INT CONSTRAINT "small-big" REFERENCES big (id) ON DELETE RESTRICT DEFERRABLE);

  -- PostgreSQL copies a foreign key to every partition, and adds a hidden one for every partition that it points to.
  CREATE TABLE events (id INT, day DATE, user_id INT CONSTRAINT events_user REFERENCES users (id), PRIMARY KEY (id, day)) PARTITION BY RANGE (day);
  CREATE TABLE events_2026 PARTITION OF events FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
  CREATE TABLE events_2027 PARTITION OF events FOR VALUES FROM ('2027-01-01') TO ('2028-01-01') PARTITION BY RANGE (day);
  CREATE TABLE events_2027_1 PARTITION OF events_2027 FOR VALUES FROM ('2027-01-01') TO ('2027-07-01');
  CREATE TABLE event_notes (id INT PRIMARY KEY, event_id INT, event_day DATE, CONSTRAINT notes_event FOREIGN KEY (event_id, event_day) REFERENCES events (id, day));

  CREATE TABLE keys_b.users (id INT PRIMARY KEY);
  CREATE TABLE keys_b.posts (id INT PRIMARY KEY, author INT, CONSTRAINT fk_owner FOREIGN KEY (author) REFERENCES keys_b.users (id) ON UPDATE CASCADE);
  CREATE TABLE keys_b.logs (id INT PRIMARY KEY, user_id INT CONSTRAINT logs_user REFERENCES keys_a.users (id) ON DELETE SET NULL);
  RESET search_path;`;

const relations = [
  "keys_a.avatar.id -> keys_a.users.id",
  "keys_a.avatar.user_id -> keys_a.profile.id",
  "keys_a.event_notes.event_day -> keys_a.events.day",
  "keys_a.event_notes.event_id -> keys_a.events.id",
  "keys_a.events.user_id -> keys_a.users.id",
  "keys_a.events_2026.user_id -> keys_a.users.id",
  "keys_a.events_2027.user_id -> keys_a.users.id",
  "keys_a.events_2027_1.user_id -> keys_a.users.id",
  "keys_a.files.team -> keys_a.teams.id on delete CASCADE",
  "keys_a.late.owner -> keys_a.users.id",
  "keys_a.nodes.parent -> keys_a.nodes.id on delete SET DEFAULT",
  "keys_a.order_lines.order_no -> keys_a.orders.no on delete CASCADE on update SET NULL",
  "keys_a.order_lines.order_shop -> keys_a.orders.shop on delete CASCADE on update SET NULL",
  "keys_a.posts.author -> keys_a.users.id",
  "keys_a.small.big_id -> keys_a.big.id on delete RESTRICT",
  "keys_a.twice.owner -> keys_a.teams.id",
  "keys_a.twice.owner -> keys_a.users.id",
  "keys_b.logs.user_id -> keys_a.users.id on delete SET NULL",
  "keys_b.posts.author -> keys_b.users.id on update CASCADE",
];

suite("keys of PostgreSQL tables", () => {
  let client: pg.Client;
  const read = async () => (await postgresqlConnector.fetchSchema(client, info)).filter(table => /^keys_[ab]$/.test(table.table_schema!));
  const readRelations = async () => (await read()).flatMap(table => table.foreign_keys!.map(key =>
    `${table.table_name}.${key.column} -> ${key.ref_table}.${key.ref_column}${key.on_delete === "NO ACTION" ? "" : ` on delete ${key.on_delete}`}${key.on_update === "NO ACTION" ? "" : ` on update ${key.on_update}`}`)).sort();

  beforeAll(async () => {
    client = new pg.Client({ host: info.host, port: info.port, user: info.user, password: info.password, database: info.database });
    await client.connect();
  });
  beforeEach(async () => { await client.query(`${dropAll}; ${tables}`); });
  afterAll(async () => {
    await client.query(dropAll);
    await client.end();
  });

  it("reads every column of a foreign key once, with its own target", async () => {
    expect(await readRelations()).toEqual(relations);
  });

  it("draws every relationship once in the ERD of the database", async () => {
    const ids = dbSchemaToCanvas(await read(), null).edges.map(edge => edge.id).sort();
    expect(ids).toEqual(relations.map(relation => relation.replace(" -> ", "->").replace(/ on .*/, "")));
  });

  it("reads the columns of every primary key, and every column once", async () => {
    const schema = await read();
    const columns = (name: string) => schema.find(table => table.table_name === `keys_a.${name}`)!.columns.map(column => `${column.name}${column.is_pk ? "*" : ""}`);
    expect(columns("profile")).toEqual(["id*", "user_id"]);
    expect(columns("avatar")).toEqual(["id", "user_id*"]);
    expect(columns("orders")).toEqual(["note", "no*", "shop*"]);
    expect(columns("events_2026")).toEqual(["id*", "day*", "user_id"]);
    expect(columns("order_lines")).toEqual(["id*", "order_no", "order_shop"]);
  });

  it("reads the same keys for a login that can only read the tables", async () => {
    const owner = await read();
    await client.query(`DROP ROLE IF EXISTS integration_keys_reader; CREATE ROLE integration_keys_reader;
      GRANT USAGE ON SCHEMA keys_a, keys_b TO integration_keys_reader;
      GRANT SELECT ON ALL TABLES IN SCHEMA keys_a, keys_b TO integration_keys_reader`);
    try {
      await client.query("SET ROLE integration_keys_reader");
      expect((await read()).map(({ table_name, columns, foreign_keys }) => ({ table_name, columns, foreign_keys })))
        .toEqual(owner.map(({ table_name, columns, foreign_keys }) => ({ table_name, columns, foreign_keys })));

      // The table is still listed for a login that may only write to it, but the record editor could not show its rows.
      await client.query("RESET ROLE; REVOKE SELECT ON keys_a.teams FROM integration_keys_reader; GRANT INSERT, REFERENCES ON keys_a.teams TO integration_keys_reader; SET ROLE integration_keys_reader");
      expect((await read()).map(table => table.table_name)).toContain("keys_a.teams");
      expect(await readRelations()).toEqual(relations.filter(relation => !relation.includes("keys_a.teams")));
    } finally {
      await client.query("RESET ROLE; DROP OWNED BY integration_keys_reader; DROP ROLE integration_keys_reader");
    }
  });

  it("reads hundreds of tables in a few seconds", async () => {
    await client.query(`CREATE SCHEMA keys_many; DO $$ BEGIN
      FOR i IN 1..600 LOOP
        EXECUTE format('CREATE TABLE keys_many.t%s (id INT PRIMARY KEY, a INT, b INT, c TEXT, CONSTRAINT t%s_a FOREIGN KEY (a) REFERENCES keys_many.t%s (id), CONSTRAINT t%s_b FOREIGN KEY (b) REFERENCES keys_many.t%s (id))', i, i, (i + 1) / 2, i, (i + 2) / 3);
      END LOOP; END $$; ANALYZE; SET statement_timeout = '30s'`);
    try {
      const start = Date.now();
      const many = (await postgresqlConnector.fetchSchema(client, info)).filter(table => table.table_schema === "keys_many");
      expect(many.flatMap(table => table.foreign_keys!)).toHaveLength(1200);
      // About two seconds. A query that reads the keys of every table again for each table takes more than ten, and the connection stops after 30.
      expect(Date.now() - start).toBeLessThan(8_000);
    } finally {
      await client.query("RESET statement_timeout");
    }
  }, 90_000);

  describe("saving a column that has a foreign key", () => {
    /** Every constraint of both schemas as PostgreSQL would write it. */
    const constraints = async () => (await client.query(`SELECT conrelid::regclass || ': ' || conname || ' ' || pg_get_constraintdef(oid) AS sql
      FROM pg_constraint WHERE connamespace IN ('keys_a'::regnamespace, 'keys_b'::regnamespace) AND contype IN ('p', 'u', 'f') ORDER BY 1`)).rows.map(row => row.sql as string);
    const commentOf = async (table: string, column: string) =>
      (await client.query("SELECT col_description($1::regclass, attnum) AS comment FROM pg_attribute WHERE attrelid = $1::regclass AND attname = $2", [table, column])).rows[0].comment;

    /** Saves the column like the panel, which shows the first foreign key of the column and sends it with every save. */
    const save = async (path: string, change: { column?: Record<string, unknown>; foreignKey?: Record<string, unknown>; tableName?: string } = {}) => {
      const [, tableName, columnName] = path.match(/^(.+)\.(\w+)$/)!;
      const schema = await read();
      const table = schema.find(item => item.table_name === tableName)!;
      const column = table.columns.find(item => item.name === columnName)!;
      const { column: _column, deferrable: _deferrable, ...foreignKey } = (table.foreign_keys!.find(key => key.column === columnName) || {}) as Record<string, unknown>;
      const statements = buildStructureStatements("postgresql", table, {
        tableName: change.tableName ?? tableName,
        columnName,
        column: { name: columnName, type: columnTypeWithModifiers("postgresql", column.full_type!, "", "", ""), is_nullable: column.is_nullable, comment: "saved", ...change.column },
        foreignKey: { enabled: Boolean(foreignKey.constraint_name), ...foreignKey, ...change.foreignKey },
      }, schema);
      await client.query("BEGIN");
      try {
        for (const sql of statements) await client.query(sql);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    };

    it.each([
      "keys_a.files.team", "keys_a.posts.author", "keys_a.profile.id", "keys_a.order_lines.order_no", "keys_a.order_lines.order_shop", "keys_a.nodes.parent", "keys_a.twice.owner",
      "keys_a.late.owner", "keys_a.small.big_id", "keys_a.events.user_id", "keys_a.event_notes.event_id", "keys_b.posts.author", "keys_b.logs.user_id",
    ])("leaves every key alone when only the comment of %s changes", async path => {
      const before = await constraints();
      await save(path);
      expect(await constraints()).toEqual(before);
      expect(await commentOf(path.replace(/\.\w+$/, ""), path.split(".").pop()!)).toBe("saved");
    });

    it("keeps the foreign key when the column gets another name or a type that fits", async () => {
      await save("keys_a.small.big_id", { column: { name: "parent_id", type: "BIGINT" } });
      await save("keys_a.nodes.parent", { tableName: "keys_a.tree" });
      expect(await readRelations()).toEqual(expect.arrayContaining([
        "keys_a.small.parent_id -> keys_a.big.id on delete RESTRICT",
        "keys_a.tree.parent -> keys_a.tree.id on delete SET DEFAULT",
      ]));
    });

    it("replaces a foreign key that changed, and keeps it deferrable", async () => {
      await client.query("DELETE FROM keys_a.late");
      await save("keys_a.late.owner", { foreignKey: { constraint_name: "late_team", ref_table: "keys_a.teams", on_delete: "CASCADE" } });
      await save("keys_a.files.team", { foreignKey: { on_delete: "SET NULL" } });
      expect((await constraints()).filter(sql => /^keys_a\.(late|files): .*FOREIGN KEY/.test(sql))).toEqual([
        "keys_a.files: fk_owner FOREIGN KEY (team) REFERENCES keys_a.teams(id) ON DELETE SET NULL",
        "keys_a.late: late_team FOREIGN KEY (owner) REFERENCES keys_a.teams(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED",
      ]);
    });

    it("refuses to change a foreign key over several columns, but can turn it off", async () => {
      const before = await constraints();
      await expect(save("keys_a.order_lines.order_shop", { foreignKey: { on_delete: "SET NULL" } })).rejects.toThrow('Foreign key "lines_order" covers several columns and cannot be changed here');
      expect(await constraints()).toEqual(before);
      await save("keys_a.order_lines.order_shop", { foreignKey: { enabled: false } });
      expect(await constraints()).toEqual(before.filter(sql => !sql.includes(" lines_order ")));
    });
  });
});
