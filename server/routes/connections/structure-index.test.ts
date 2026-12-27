import { describe, expect, it } from "vitest";
import { buildCreateTableSql, buildStructureStatements } from "./structure-helpers.js";
import { buildIndexStatements } from "./structure-index.js";

const columns = [{ name: "id", type: "bigint", is_pk: true }, { name: "email", type: "text", is_nullable: true }, { name: "status", type: "text", is_nullable: true }];
const plain = { name: "users_status", algorithm: "btree", is_unique: false, column_name: "status,email" };

const postgresql = {
  table_name: "users",
  table_schema: "public",
  columns,
  indexes: [
    { name: "users_pkey", algorithm: "btree", is_unique: true, is_primary: true, column_name: "id" },
    { name: "users_active", algorithm: "btree", is_unique: true, column_name: "(email) WHERE (status = 'active'::text)", definition: "CREATE UNIQUE INDEX users_active ON public.users USING btree (email) WHERE (status = 'active'::text)" },
    { name: "users_late", algorithm: "btree", is_unique: true, column_name: "UNIQUE (email) DEFERRABLE", definition: "ALTER TABLE public.users ADD CONSTRAINT users_late UNIQUE (email) DEFERRABLE" },
    plain,
  ],
};
const mysql = {
  table_name: "users",
  columns,
  indexes: [
    { name: "PRIMARY", algorithm: "BTREE", is_unique: true, is_primary: true, column_name: "id" },
    { name: "users_lower", algorithm: "BTREE", is_unique: true, column_name: "(`email`, (lower(`status`)))", definition: "CREATE UNIQUE INDEX `users_lower` USING BTREE ON `users` (`email`, (lower(`status`)))", columns: ["email", null] },
    { name: "users_prefix", algorithm: "BTREE", is_unique: true, column_name: "(`email`(10))", definition: "CREATE UNIQUE INDEX `users_prefix` USING BTREE ON `users` (`email`(10))", columns: ["email"] },
    { ...plain, algorithm: "BTREE" },
  ],
};

describe("an index that is more than its columns", () => {
  it("is renamed, never written again", () => {
    expect(buildIndexStatements("postgresql", postgresql, { indexName: "users_active", index: { name: "active_users" } })).toEqual(["ALTER INDEX \"public\".\"users_active\" RENAME TO \"active_users\""]);
    expect(buildIndexStatements("mysql", mysql, { indexName: "users_lower", index: { name: "lower_users" } })).toEqual(["ALTER TABLE `users` RENAME INDEX `users_lower` TO `lower_users`"]);
    expect(buildIndexStatements("mysql", mysql, { indexName: "users_lower", index: { name: "users_lower" } })).toEqual([]);
  });

  it("refuses everything else that a form can send", () => {
    for (const change of [{ columns: ["email"] }, { is_unique: true }, { algorithm: "btree" }]) {
      expect(() => buildIndexStatements("postgresql", postgresql, { indexName: "users_active", index: { name: "users_active", ...change } })).toThrow("can only be renamed or deleted");
      expect(() => buildIndexStatements("mysql", mysql, { indexName: "users_lower", index: { name: "users_lower", ...change } })).toThrow("can only be renamed or deleted");
    }
  });

  it("is deleted, with its constraint on PostgreSQL", () => {
    expect(buildIndexStatements("postgresql", postgresql, { deleteIndexName: "users_active" })).toEqual(["DROP INDEX \"public\".\"users_active\""]);
    expect(buildIndexStatements("postgresql", postgresql, { deleteIndexName: "users_late" })).toEqual(["ALTER TABLE \"public\".\"users\" DROP CONSTRAINT \"users_late\""]);
    expect(buildIndexStatements("mysql", mysql, { deleteIndexName: "users_lower" })).toEqual(["DROP INDEX `users_lower` ON `users`"]);
  });

  it("is not a duplicate of an index on its columns", () => {
    const index = { name: "users_email", columns: ["email"], is_unique: true, algorithm: "btree" };
    expect(buildIndexStatements("mysql", mysql, { indexName: "__new__", index })).toEqual(["ALTER TABLE `users` ADD UNIQUE INDEX `users_email` USING BTREE (`email`)"]);
    expect(buildIndexStatements("postgresql", postgresql, { indexName: "__new__", index })).toEqual(["CREATE UNIQUE INDEX \"users_email\" ON \"public\".\"users\" USING btree (\"email\")"]);
  });

  it("is in the table SQL as the database gives it", () => {
    const [table, ...indexes] = buildCreateTableSql("postgresql", postgresql).split("\n\n");
    expect(table).toContain("PRIMARY KEY (\"id\")");
    expect(indexes).toEqual([
      "CREATE UNIQUE INDEX users_active ON public.users USING btree (email) WHERE (status = 'active'::text);",
      "ALTER TABLE public.users ADD CONSTRAINT users_late UNIQUE (email) DEFERRABLE;",
      "CREATE INDEX \"users_status\" ON \"public\".\"users\" USING btree (\"status\", \"email\");",
    ]);
    const mysqlSql = buildCreateTableSql("mysql", mysql);
    expect(mysqlSql).toContain("CREATE UNIQUE INDEX `users_lower` USING BTREE ON `users` (`email`, (lower(`status`)));");
    expect(mysqlSql.match(/users_lower/g)).toHaveLength(1);
  });

  it("writes such a primary key once", () => {
    const definition = "ALTER TABLE public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id) INCLUDE (email)";
    const sql = buildCreateTableSql("postgresql", { ...postgresql, indexes: [{ name: "users_pkey", is_unique: true, is_primary: true, column_name: "PRIMARY KEY (id) INCLUDE (email)", definition }] });
    expect(sql.match(/PRIMARY KEY/g)).toHaveLength(1);
    expect(sql).toContain(`${definition};`);
  });
});

describe("an index that is only its columns", () => {
  const save = (type: string, table: any, change: object) => buildIndexStatements(type, table, { indexName: "users_status", index: { name: "users_status", columns: ["status", "email"], is_unique: false, algorithm: "btree", ...change } });

  it("keeps the index when only its name changes", () => {
    expect(save("postgresql", postgresql, { name: "status_users" })).toEqual(["ALTER INDEX \"public\".\"users_status\" RENAME TO \"status_users\""]);
    expect(save("mysql", mysql, { name: "status_users" })).toEqual(["ALTER TABLE `users` RENAME INDEX `users_status` TO `status_users`"]);
    expect(save("mysql", mysql, {})).toEqual([]);
  });

  it("is written again when anything else changes", () => {
    expect(save("postgresql", postgresql, { columns: ["email", "status"] })).toEqual(["DROP INDEX \"public\".\"users_status\"", "CREATE INDEX \"users_status\" ON \"public\".\"users\" USING btree (\"email\", \"status\")"]);
    expect(save("mysql", mysql, { is_unique: true })).toEqual(["ALTER TABLE `users` DROP INDEX `users_status`, ADD UNIQUE INDEX `users_status` USING BTREE (`status`, `email`)"]);
    expect(save("mysql", mysql, { algorithm: "" })).toEqual(["ALTER TABLE `users` DROP INDEX `users_status`, ADD INDEX `users_status` (`status`, `email`)"]);
  });
});

describe("deleting a column of a UNIQUE index", () => {
  const drop = (type: string, table: any, deleteColumnName: string) => buildStructureStatements(type, table, { deleteColumnName });
  const unique = { name: "users_email_status", algorithm: "BTREE", is_unique: true, column_name: "email,status" };

  it("deletes the whole index on MySQL, which would keep the other columns", () => {
    expect(drop("mysql", { ...mysql, indexes: [...mysql.indexes, unique] }, "email")).toEqual(["ALTER TABLE `users` DROP COLUMN `email`, DROP INDEX `users_lower`, DROP INDEX `users_email_status`"]);
    expect(drop("mysql", { ...mysql, indexes: [unique] }, "status")).toEqual(["ALTER TABLE `users` DROP COLUMN `status`, DROP INDEX `users_email_status`"]);
    expect(drop("mysql", { ...mysql, indexes: [plain] }, "status")).toEqual(["ALTER TABLE `users` DROP COLUMN `status`"]);
  });

  it("leaves it to PostgreSQL, which deletes the whole index", () => {
    expect(drop("postgresql", { ...postgresql, indexes: [unique] }, "email")).toEqual(["ALTER TABLE \"public\".\"users\" DROP COLUMN \"email\""]);
  });
});
