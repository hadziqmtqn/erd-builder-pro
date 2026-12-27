import { describe, expect, it } from "vitest";
import { buildConstraintStatements } from "./structure-helpers.js";
import { buildIndexStatements } from "./structure-index.js";

const table = {
  table_name: "posts",
  columns: [{ name: "user_id", type: "bigint" }, { name: "title", type: "varchar" }],
  checks: [{ name: "posts_user_id_positive", expression: "user_id > 0" }],
  indexes: [{ name: "posts_title_idx", is_unique: false, is_primary: false, column_name: "title", algorithm: "BTREE" }],
};

// MySQL commits every ALTER TABLE on its own, so the old check or index is only safe when one statement replaces it.
describe("replacing a check or an index on MySQL", () => {
  it("replaces a check in one statement", () => {
    const save = (name: string, expression: string) => buildConstraintStatements("mysql", table, { checkName: "posts_user_id_positive", check: { name, expression } });
    expect(save("posts_user_id_valid", "user_id > 0")).toEqual([
      "ALTER TABLE `posts` DROP CHECK `posts_user_id_positive`, ADD CONSTRAINT `posts_user_id_valid` CHECK (user_id > 0)",
    ]);
    expect(save("posts_user_id_positive", "user_id > 1")).toEqual([
      "ALTER TABLE `posts` DROP CHECK `posts_user_id_positive`, ADD CONSTRAINT `posts_user_id_positive` CHECK (user_id > 1)",
    ]);
  });

  it("replaces an index in one statement", () => {
    expect(buildIndexStatements("mysql", table, {
      indexName: "posts_title_idx",
      index: { name: "posts_title_key", columns: ["title", "user_id"], is_unique: true, algorithm: "btree" },
    })).toEqual(["ALTER TABLE `posts` DROP INDEX `posts_title_idx`, ADD UNIQUE INDEX `posts_title_key` USING BTREE (`title`, `user_id`)"]);
  });

  it("adds a new check or index without dropping one", () => {
    expect(buildConstraintStatements("mysql", table, { checkName: "__new__", check: { name: "posts_title_set", expression: "title <> ''" } }))
      .toEqual(["ALTER TABLE `posts` ADD CONSTRAINT `posts_title_set` CHECK (title <> '')"]);
    expect(buildIndexStatements("mysql", table, { indexName: "__new__", index: { name: "posts_user_id_idx", columns: ["user_id"], is_unique: false } }))
      .toEqual(["ALTER TABLE `posts` ADD INDEX `posts_user_id_idx` (`user_id`)"]);
  });
});
