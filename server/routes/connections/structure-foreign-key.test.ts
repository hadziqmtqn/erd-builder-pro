import { describe, expect, it } from "vitest";
import { buildStructureStatements } from "./structure-helpers.js";

const users = { table_name: "users", columns: [{ name: "id", type: "bigint", full_type: "bigint" }, { name: "team_id", type: "bigint", full_type: "bigint" }] };
const posts = {
  table_name: "posts",
  columns: [{ name: "user_id", type: "bigint", full_type: "bigint", is_nullable: false }],
  foreign_keys: [{ column: "user_id", ref_table: "users", ref_column: "id", constraint_name: "posts_user_fk", on_delete: "CASCADE", on_update: "NO ACTION" }],
};
const sameKey = { enabled: true, ref_table: "users", ref_column: "id", constraint_name: "posts_user_fk", on_delete: "CASCADE", on_update: "NO ACTION" };
const modifyColumn = "ALTER TABLE `posts` MODIFY COLUMN `user_id` bigint NOT NULL";
const setNull = "FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE NO ACTION";

/** The statements for saving the column `user_id`, as the panel sends it. */
function save(foreignKey: Record<string, unknown>, { type = "mysql", table = posts as any, others = [] as any[], name = "user_id" } = {}) {
  const column = { name, type: "bigint", is_nullable: false };
  return buildStructureStatements(type, table, { columnName: "user_id", column, foreignKey: { ...sameKey, ...foreignKey } }, [users, table, ...others]);
}

// MySQL commits every ALTER TABLE on its own, so the old foreign key is only safe when one statement replaces it.
describe("saving a MySQL column that has a foreign key", () => {
  it("leaves a foreign key alone that did not change", () => {
    expect(save({})).toEqual([modifyColumn]);
    expect(save({}, { name: "author_id" })).toEqual([
      "ALTER TABLE `posts` RENAME COLUMN `user_id` TO `author_id`",
      "ALTER TABLE `posts` MODIFY COLUMN `author_id` bigint NOT NULL",
    ]);
    const oddName = { ...posts, foreign_keys: [{ ...posts.foreign_keys[0], constraint_name: "posts-user" }] };
    expect(save({ constraint_name: "posts-user" }, { table: oddName })).toEqual([modifyColumn]);
    expect(() => save({ constraint_name: "posts-user", on_delete: "SET NULL" }, { table: oddName })).toThrow("Invalid foreign key constraint name");
  });

  it("replaces a foreign key in one statement when its name changes", () => {
    expect(save({ constraint_name: "posts_author_fk", on_delete: "SET NULL" })).toEqual([
      modifyColumn,
      `ALTER TABLE \`posts\` DROP FOREIGN KEY \`posts_user_fk\`, ADD CONSTRAINT \`posts_author_fk\` ${setNull}`,
    ]);
    expect(save({ constraint_name: "" }).at(-1)).toContain("DROP FOREIGN KEY `posts_user_fk`, ADD CONSTRAINT `fk_posts_user_id` FOREIGN KEY");
  });

  it("goes through a temporary name when the name stays the same", () => {
    expect(save({ on_delete: "SET NULL" })).toEqual([
      modifyColumn,
      `ALTER TABLE \`posts\` DROP FOREIGN KEY \`posts_user_fk\`, ADD CONSTRAINT \`posts_user_fk_tmp1\` ${setNull}`,
      `ALTER TABLE \`posts\` DROP FOREIGN KEY \`posts_user_fk_tmp1\`, ADD CONSTRAINT \`posts_user_fk\` ${setNull}`,
    ]);
  });

  it("treats names that differ only in case as the same name, as MySQL does", () => {
    expect(save({ constraint_name: "POSTS_user_fk" }).slice(1).map(sql => sql.split(" FOREIGN KEY (")[0])).toEqual([
      "ALTER TABLE `posts` DROP FOREIGN KEY `posts_user_fk`, ADD CONSTRAINT `POSTS_user_fk_tmp1`",
      "ALTER TABLE `posts` DROP FOREIGN KEY `POSTS_user_fk_tmp1`, ADD CONSTRAINT `POSTS_user_fk`",
    ]);
  });

  it("picks a temporary name that is free in the database and not longer than 64 characters", () => {
    const comments = { table_name: "comments", columns: [], foreign_keys: [{ column: "user_id", constraint_name: "POSTS_USER_FK_TMP1" }] };
    expect(save({ on_delete: "SET NULL" }, { others: [comments] })[1]).toContain("ADD CONSTRAINT `posts_user_fk_tmp2`");

    const longName = "f".repeat(64);
    const table = { ...posts, foreign_keys: [{ ...posts.foreign_keys[0], constraint_name: longName }] };
    const temporaryName = save({ constraint_name: longName, on_delete: "SET NULL" }, { table })[1].match(/ADD CONSTRAINT `(\w+)`/)![1];
    expect(temporaryName).not.toBe(longName);
    expect(temporaryName.length).toBeLessThanOrEqual(64);
  });

  it.each([
    ["referenced table", { ref_table: "accounts" }],
    ["referenced column", { ref_column: "team_id" }],
    ["ON DELETE", { on_delete: "RESTRICT" }],
    ["ON UPDATE", { on_update: "CASCADE" }],
  ])("replaces the foreign key when only its %s changes", (_name, change) => {
    expect(save(change, { others: [{ ...users, table_name: "accounts" }] })).toHaveLength(3);
  });

  it("does not replace a key over several columns with the one column that the panel shows", () => {
    const table = { ...posts, foreign_keys: [{ ...posts.foreign_keys[0], column: "team_id", ref_column: "team_id" }, ...posts.foreign_keys] };
    expect(save({}, { table })).toEqual([modifyColumn]);
    for (const change of [{ on_delete: "SET NULL" }, { constraint_name: "posts_author_fk" }]) {
      expect(() => save(change, { table })).toThrow('Foreign key "posts_user_fk" covers several columns and cannot be changed here');
    }
    expect(save({ enabled: false }, { table }).at(-1)).toBe("ALTER TABLE `posts` DROP FOREIGN KEY `posts_user_fk`");
  });

  // BUG-192: the open database also has a table `users`, and the key must not move there.
  describe("that points to another database", () => {
    const otherKey = { ref_schema: "crm-live", ref_table: "crm-live.users", ref_column: "id" };
    const table = { ...posts, foreign_keys: [{ ...posts.foreign_keys[0], ...otherKey }] };
    const target = { ref_table: otherKey.ref_table };
    const reference = "FOREIGN KEY (`user_id`) REFERENCES `crm-live`.`users` (`id`)";

    it("keeps the key when only the column changes, also when the open database has no such table or one of another type", () => {
      expect(save(target, { table })).toEqual([modifyColumn]);
      const column = { name: "user_id", type: "bigint", is_nullable: false };
      for (const schema of [[table], [table, { ...users, columns: [{ name: "id", type: "int", full_type: "int" }] }]]) {
        expect(buildStructureStatements("mysql", table, { columnName: "user_id", column, foreignKey: { ...sameKey, ...target } }, schema)).toEqual([modifyColumn]);
      }
    });

    it("leaves the type check to MySQL when the column gets another type", () => {
      const column = { name: "user_id", type: "int", is_nullable: false };
      expect(buildStructureStatements("mysql", table, { columnName: "user_id", column, foreignKey: { ...sameKey, ...target } }, [users, table]))
        .toEqual(["ALTER TABLE `posts` MODIFY COLUMN `user_id` int NOT NULL"]);
    });

    it("keeps the target when the name or an action changes", () => {
      expect(save({ ...target, constraint_name: "posts_author_fk" }, { table })).toEqual([
        modifyColumn,
        `ALTER TABLE \`posts\` DROP FOREIGN KEY \`posts_user_fk\`, ADD CONSTRAINT \`posts_author_fk\` ${reference} ON DELETE CASCADE ON UPDATE NO ACTION`,
      ]);
      for (const change of [{ on_delete: "SET NULL" }, { on_update: "CASCADE" }]) {
        const [, ...replaced] = save({ ...target, ...change }, { table });
        expect(replaced).toHaveLength(2);
        for (const sql of replaced) expect(sql).toContain(reference);
      }
    });

    it("moves only when the user picks a table of the open database", () => {
      expect(save({ constraint_name: "posts_author_fk" }, { table })[1]).toContain("REFERENCES `users` (`id`)");
      expect(() => save({ ...target, ref_column: "team_id" }, { table })).toThrow("Invalid referenced table");
      expect(() => save({ ref_table: "other.users" }, { table })).toThrow("Invalid referenced table");
    });

    it("does not stop the local table of the same name from being renamed", () => {
      expect(buildStructureStatements("mysql", users, { tableName: "members" }, [users, table])).toEqual(["RENAME TABLE `users` TO `members`"]);
    });
  });

  it("only drops a foreign key that is turned off and only adds a new one", () => {
    expect(save({ enabled: false })).toEqual([modifyColumn, "ALTER TABLE `posts` DROP FOREIGN KEY `posts_user_fk`"]);
    expect(save({ on_delete: "SET NULL" }, { table: { ...posts, foreign_keys: [] } })).toEqual([modifyColumn, `ALTER TABLE \`posts\` ADD CONSTRAINT \`posts_user_fk\` ${setNull}`]);
  });
});

describe("saving a PostgreSQL column that has a foreign key", () => {
  const table = { ...posts, table_schema: "public" };
  const [{ ...key }] = posts.foreign_keys;
  const drop = 'ALTER TABLE "public"."posts" DROP CONSTRAINT IF EXISTS "posts_user_fk"';
  const add = (name: string, onDelete: string) => `ALTER TABLE "public"."posts" ADD CONSTRAINT "${name}" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE ${onDelete} ON UPDATE NO ACTION`;
  const saveKey = (change: Record<string, unknown>, foreign_keys: any[] = [key], others: any[] = []) =>
    save(change, { type: "postgresql", table: { ...table, foreign_keys }, others }).filter(sql => / CONSTRAINT /.test(sql));

  it("leaves a foreign key alone that did not change", () => {
    expect(saveKey({})).toEqual([]);
    expect(save({}, { type: "postgresql", table, name: "author_id" }).join()).not.toContain("CONSTRAINT");
    // PostgreSQL accepts names and pairs of types that the panel would not write itself.
    const accounts = { table_name: "accounts", columns: [{ name: "id", type: "integer", full_type: "integer" }] };
    const odd = { ref_table: "accounts", constraint_name: "posts-user" };
    expect(saveKey(odd, [{ ...key, ...odd }], [accounts])).toEqual([]);
    expect(() => saveKey({ ref_table: "accounts" }, [key], [accounts])).toThrow("Foreign key column type must match");
  });

  it("replaces one that changed in two statements, which run in one transaction, and keeps it deferrable", () => {
    expect(saveKey({ constraint_name: "posts_author_fk", on_delete: "SET NULL" })).toEqual([drop, add("posts_author_fk", "SET NULL")]);
    expect(saveKey({ on_delete: "SET NULL" }, [{ ...key, deferrable: "DEFERRABLE INITIALLY DEFERRED" }])).toEqual([drop, `${add("posts_user_fk", "SET NULL")} DEFERRABLE INITIALLY DEFERRED`]);
  });

  it("does not replace a key over several columns with the one column that the panel shows", () => {
    const pair = [{ ...key, column: "team_id", ref_column: "team_id" }, key];
    expect(saveKey({}, pair)).toEqual([]);
    expect(() => saveKey({ on_delete: "SET NULL" }, pair)).toThrow('Foreign key "posts_user_fk" covers several columns and cannot be changed here');
    expect(saveKey({ enabled: false }, pair)).toEqual([drop]);
  });
});
