import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory store with the Prisma calls the export and the ERD import make. It honours `include` and
// rejects a repeated id, so a table left out of the export query or a row id used twice also fails here.
const { prisma, rows } = vi.hoisted(() => {
  const rows: Record<string, any[]> = {
    project: [], note: [], diagram: [], flowchart: [], drawing: [], aiChatSession: [],
    entity: [], column: [], relationship: [], tableConstraint: [], tableIndex: [],
  };
  const children: Record<string, [table: string, parentKey: string]> = {
    entities: ["entity", "diagramId"], relationships: ["relationship", "diagramId"],
    columns: ["column", "entityId"], constraints: ["tableConstraint", "entityId"], indexes: ["tableIndex", "entityId"],
  };
  const load = (table: string, include: Record<string, any> = {}, parentKey?: string, parentId?: unknown): any[] =>
    rows[table].filter(row => !parentKey || row[parentKey] === parentId).map(row => ({
      ...row,
      ...Object.fromEntries(Object.entries(include).map(([name, options]) =>
        [name, load(children[name][0], options.include, children[name][1], row.id)])),
    }));
  const model = (table: string) => ({
    findMany: async ({ include }: any) => load(table, include),
    findUnique: async ({ where }: any) => rows[table].find(row => row.uid === where.uid) ?? null,
    create: async ({ data }: any) => {
      const row = { id: rows[table].length + 1, ...data };
      if (rows[table].some(item => item.id === row.id)) throw new Error(`Unique constraint failed: ${table}.id ${row.id}`);
      rows[table].push(row);
      return row;
    },
  });
  return {
    rows,
    prisma: {
      ...Object.fromEntries(Object.keys(rows).map(table => [table, model(table)])),
      $transaction: (writes: Promise<unknown>[]) => Promise.all(writes),
    },
  };
});
vi.mock("../../lib/prisma.js", () => ({ prisma }));

import { exportHandler } from "./controller.js";
import { importDiagrams } from "./diagram-importer.js";
import { scopeMetadataId } from "../diagrams/metadata-id.js";

const at = new Date("2026-08-06T03:00:00.000Z");

const column = (id: string, entityId: string, name: string, sortOrder: number, details = {}) => ({
  id, entityId, name, type: "BIGINT", isPk: false, isNullable: false, isUnique: false, defaultValue: null, enumValues: null,
  comment: null, maxLength: null, numericPrecision: null, numericScale: null, sortOrder, createdAt: at, ...details,
});

// Constraint and index ids are stored as the save path writes them: `<table id>:<kind>:<table>:<key>`.
const shop = () => ({
  diagram: [{
    id: 1, uid: "0f0f8d0a-6c1c-4a0e-9d0f-2b8a4c1d7e11", name: "Shop", userId: "user-1", projectId: null, isDeleted: false,
    viewportX: 12, viewportY: -8, viewportZoom: 0.75, dbmlSource: "Table users {\n  id bigint [pk]\n}", createdAt: at, updatedAt: at,
  }],
  entity: [
    { id: "t-users", diagramId: 1, name: "users", x: 40, y: 60, color: "#0ea5e9", comment: "People who can sign in", createdAt: at },
    { id: "t-orders", diagramId: 1, name: "orders", x: 420, y: 60, color: "#f97316", comment: null, createdAt: at },
  ],
  column: [
    column("c-user-id", "t-users", "id", 0, { isPk: true }),
    column("c-user-email", "t-users", "email", 1, { type: "VARCHAR", maxLength: 190, isUnique: true }),
    column("c-user-role", "t-users", "role", 2, { type: "ENUM", enumValues: "admin,member", defaultValue: "'member'" }),
    column("c-order-user", "t-orders", "user_id", 0, { isPk: true }),
    column("c-order-number", "t-orders", "number", 1, { isPk: true }),
    column("c-order-total", "t-orders", "total", 2, {
      type: "DECIMAL", numericPrecision: 12, numericScale: 2, isNullable: true, defaultValue: "0", comment: "Before tax",
    }),
  ],
  tableConstraint: [
    {
      id: "t-orders:constraint:orders:primary_key:user_id,number", entityId: "t-orders", kind: "primary_key", name: null,
      columnIds: '["c-order-user","c-order-number"]', expression: null, createdAt: at,
    },
    {
      id: "t-orders:constraint:orders:unique:number,total", entityId: "t-orders", kind: "unique", name: "orders_number_total_unique",
      columnIds: '["c-order-number","c-order-total"]', expression: null, createdAt: at,
    },
    {
      id: "t-orders:constraint:orders:check:0", entityId: "t-orders", kind: "check", name: "orders_total_check",
      columnIds: "[]", expression: "total >= 0", createdAt: at,
    },
  ],
  tableIndex: [
    {
      id: "t-users:index:users:unique:email", entityId: "t-users", name: "unique:email",
      columnIds: '["c-user-email"]', isUnique: true, algorithm: null, createdAt: at,
    },
    {
      // The column order of a composite index is part of it, and here it is not the order of the table.
      id: "t-orders:index:orders:total,number", entityId: "t-orders", name: "orders_total_number_index",
      columnIds: '["c-order-total","c-order-number"]', isUnique: false, algorithm: "btree", createdAt: at,
    },
  ],
  relationship: [{
    id: "r-orders-users", diagramId: 1, sourceEntityId: "t-orders", targetEntityId: "t-users",
    sourceColumnId: "c-order-user", targetColumnId: "c-user-id",
    sourceHandle: "col-c-order-user-source-l", targetHandle: "col-c-user-id-target-r", type: "one-to-many", label: "1:N",
    onDelete: "cascade", onUpdate: "restrict", constraintName: "fk_orders_user_id", createdAt: at,
  }],
});

/** Every stored field of one ERD, with each id replaced by the name of the table or column it points to. */
function storedErd(uid: string) {
  const diagramId = rows.diagram.find(diagram => diagram.uid === uid)?.id;
  const nameOf = (table: string, id: string) => rows[table].find(row => row.id === id)?.name ?? `unknown id ${id}`;
  const childrenOf = (table: string, entityId: string) => rows[table].filter(row => row.entityId === entityId)
    .map(({ id: _id, entityId: _entityId, columnIds, ...details }) => (columnIds === undefined ? details : {
      ...details, columns: JSON.parse(columnIds).map((columnId: string) => nameOf("column", columnId)),
    }));
  return {
    tables: rows.entity.filter(entity => entity.diagramId === diagramId).map(({ id, diagramId: _diagramId, ...details }) => ({
      ...details,
      columns: childrenOf("column", id),
      constraints: childrenOf("tableConstraint", id),
      indexes: childrenOf("tableIndex", id),
    })),
    relationships: rows.relationship.filter(relationship => relationship.diagramId === diagramId)
      .map(({ id: _id, diagramId: _diagramId, sourceEntityId, targetEntityId, sourceColumnId, targetColumnId, ...details }) => ({
        ...details,
        source: `${nameOf("entity", sourceEntityId)}.${nameOf("column", sourceColumnId)}`,
        target: `${nameOf("entity", targetEntityId)}.${nameOf("column", targetColumnId)}`,
        sourceHandle: details.sourceHandle.replace(sourceColumnId, "<column>"),
        targetHandle: details.targetHandle.replace(targetColumnId, "<column>"),
      })),
  };
}

async function exportedDiagrams(): Promise<any[]> {
  const res = { json: vi.fn(), status: vi.fn().mockReturnThis() };
  await exportHandler({ user: { id: "user-1" } } as any, res as any);
  return JSON.parse(JSON.stringify(res.json.mock.calls[0][0])).data.diagrams;
}

async function importFile(diagrams: any[]) {
  const stats = { diagrams: 0, entities: 0, columns: 0, relationships: 0, skipped_existing: 0 };
  await importDiagrams(diagrams, "user-1", new Map(), new Map(), stats as any, { write: vi.fn() } as any, 0, 1);
  return stats;
}

const clearDatabase = () => Object.keys(rows).forEach(table => { rows[table] = []; });
const sourceUid = shop().diagram[0].uid;

beforeEach(() => {
  clearDatabase();
  Object.assign(rows, shop());
});

describe("ERD export and import (BUG-143)", () => {
  it("restores every stored detail of an ERD in an empty database", async () => {
    const source = storedErd(sourceUid);
    const file = await exportedDiagrams();
    clearDatabase();

    await importFile(file);

    expect(storedErd(sourceUid)).toEqual(source);
  });

  // The export and the import list each field by name, so a field added to these tables later is lost again
  // until both carry it. A failure here means: add the field to the ERD above, then to the export and the import.
  it.each([
    ["Entity", "entity"], ["Column", "column"], ["Relationship", "relationship"],
    ["TableConstraint", "tableConstraint"], ["TableIndex", "tableIndex"],
  ])("covers every field of the %s model", (model, table) => {
    const schema = readFileSync(new URL("../../../prisma/schema.pg.prisma", import.meta.url), "utf8");
    const block = schema.match(new RegExp(`^model ${model} \\{[\\s\\S]*?^\\}`, "m"))![0];
    const fields = [...block.matchAll(/^\s+(\w+)\s+(?:String|Int|Float|Boolean|DateTime)\b/gm)].map(match => match[1]);

    expect(Object.keys(rows[table][0]).sort()).toEqual(fields.sort());
  });

  it("gives every imported constraint and index its own row, also next to the ERD it was exported from", async () => {
    const source = storedErd(sourceUid);
    const [exported] = await exportedDiagrams();

    await importFile([{ ...exported, uid: "copy-1" }, { ...exported, uid: "copy-2" }]);

    expect(storedErd(sourceUid)).toEqual(source);
    expect(storedErd("copy-1")).toEqual(source);
    expect(storedErd("copy-2")).toEqual(source);
    // Ids already scoped to their table stay the same on the next save instead of being replaced.
    for (const row of [...rows.tableConstraint, ...rows.tableIndex]) expect(scopeMetadataId(row.entityId, row.id)).toBe(row.id);
  });

  it("imports the details of a Guest file, whose constraint and index ids repeat in every ERD", async () => {
    // A Guest file holds the canvas tables as the browser keeps them (src/lib/guestExport.ts).
    const guestErd = (uid: string) => ({
      id: uid, uid, name: "Guest shop", type: "erd", is_deleted: false,
      entities: [{
        id: "g-users", name: "users", x: 10, y: 20, color: "#6366f1", comment: "Guest users",
        columns: [
          { id: "g-id", name: "id", type: "BIGINT", is_pk: true, is_nullable: false, default_value: "NULL" },
          { id: "g-team", name: "team", type: "VARCHAR", is_nullable: false, default_value: " 'core' ", enum_name: "", sort_order: 1 },
          { id: "g-email", name: "email", type: "VARCHAR", is_nullable: true, is_unique: true, default_value: null, sort_order: 2 },
        ],
        constraints: [
          { id: "constraint:users:primary_key:id", entity_id: "g-users", kind: "primary_key", name: null, column_ids: ["g-id"] },
          { id: "constraint:users:users_email_check", kind: "check", name: "users_email_check", column_names: [], column_ids: [], expression: "email <> ''" },
        ],
        indexes: [
          { id: "index:users:unique:email", entity_id: "g-users", name: "unique:email", column_ids: ["g-email"], is_unique: true, algorithm: null },
          { id: "index:users:users_team_email", name: "users_team_email", column_names: ["team", "email"], column_ids: ["g-team", "g-email"], is_unique: false, algorithm: "hash" },
        ],
      }],
      relationships: [{
        id: "g-edge", source_entity_id: "g-users", target_entity_id: "g-users", source_column_id: "g-team", target_column_id: "g-id",
        source_handle: "col-g-team-source", target_handle: "col-g-id-target", type: "one-to-many",
        on_delete: "set null", on_update: "cascade", constraint_name: "fk_users_team",
      }],
    });

    await importFile([guestErd("guest-1"), guestErd("guest-2")]);

    for (const uid of ["guest-1", "guest-2"]) {
      expect(storedErd(uid)).toMatchObject({
        tables: [{
          comment: "Guest users",
          columns: [
            { name: "id", isUnique: false, defaultValue: null },
            { name: "team", isUnique: false, defaultValue: "'core'" },
            { name: "email", isUnique: true, defaultValue: null },
          ],
          constraints: [
            { kind: "primary_key", name: null, columns: ["id"], expression: null },
            { kind: "check", name: "users_email_check", columns: [], expression: "email <> ''" },
          ],
          indexes: [
            { name: "unique:email", columns: ["email"], isUnique: true, algorithm: null },
            { name: "users_team_email", columns: ["team", "email"], isUnique: false, algorithm: "hash" },
          ],
        }],
        relationships: [{ source: "users.team", target: "users.id", onDelete: "set null", onUpdate: "cascade", constraintName: "fk_users_team" }],
      });
    }
  });

  it("reads the same details from camelCase rows with column ids stored as text", async () => {
    await importFile([{
      uid: "camel", name: "Camel",
      entities: [{
        id: "t", name: "users", columns: [{ id: "c", name: "email", isNullable: false, isUnique: true, defaultValue: "''" }],
        constraints: [{ kind: "unique", name: "users_email_unique", columnIds: '["c"]' }],
        indexes: [{ name: "users_email_index", columnIds: '["c"]', isUnique: true, algorithm: "btree" }],
      }],
      relationships: [{ sourceEntityId: "t", targetEntityId: "t", sourceColumnId: "c", targetColumnId: "c",
        sourceHandle: "col-c-source", targetHandle: "col-c-target", onDelete: "cascade", onUpdate: "restrict", constraintName: "fk_self" }],
    }]);

    expect(storedErd("camel")).toMatchObject({
      tables: [{
        columns: [{ name: "email", isUnique: true, defaultValue: "''" }],
        constraints: [{ kind: "unique", name: "users_email_unique", columns: ["email"] }],
        indexes: [{ name: "users_email_index", columns: ["email"], isUnique: true, algorithm: "btree" }],
      }],
      relationships: [{ onDelete: "cascade", onUpdate: "restrict", constraintName: "fk_self" }],
    });
  });

  it("drops the column ids of a constraint or index that match no imported column", async () => {
    // A column without a name is not imported, and a file can still list a column that was deleted.
    await importFile([{
      uid: "dangling", name: "Dangling",
      entities: [{
        id: "t", name: "users", columns: [{ id: "c", name: "email" }, { id: "unnamed", name: "" }],
        constraints: [{ kind: "unique", name: "users_unique", column_ids: ["deleted", "c"] }],
        indexes: [{ name: "users_index", column_ids: ["c", "unnamed"] }],
      }],
    }]);

    expect(storedErd("dangling").tables).toMatchObject([{
      constraints: [{ name: "users_unique", columns: ["email"] }],
      indexes: [{ name: "users_index", columns: ["email"] }],
    }]);
  });

  it("still imports a file exported before 3.5.10, which has none of these details", async () => {
    const [exported] = await exportedDiagrams();
    const oldFile = {
      ...exported,
      entities: exported.entities.map(({ comment: _comment, constraints: _constraints, indexes: _indexes, columns, ...entity }: any) => ({
        ...entity, columns: columns.map(({ is_unique: _isUnique, default_value: _defaultValue, ...rest }: any) => rest),
      })),
      relationships: exported.relationships
        .map(({ on_delete: _onDelete, on_update: _onUpdate, constraint_name: _name, ...rest }: any) => rest),
    };
    clearDatabase();

    expect(await importFile([oldFile])).toEqual({ diagrams: 1, entities: 2, columns: 6, relationships: 1, skipped_existing: 0 });

    expect([...rows.tableConstraint, ...rows.tableIndex]).toEqual([]);
    expect(rows.column.some(({ isUnique, defaultValue }) => isUnique || defaultValue)).toBe(false);
    expect(storedErd(sourceUid).relationships).toMatchObject([{ source: "orders.user_id", target: "users.id" }]);
  });
});
