import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { upsertColumns, upsertEntities, upsertRelationships, upsertTableConstraints, upsertTableIndexes, type WriteStep } from "./service.js";
import { scopeMetadataId } from "./metadata-id.js";

/**
 * Makes the stored tables and relationships of an ERD equal to the given ones, in several steps. Every write goes through
 * `write`, never straight to `prisma`: that is what stops a save after another one took its place (BUG-208).
 */
export async function saveTables(diagramId: number, entities: any[], relationships: any[], write: WriteStep): Promise<void> {
  if (!prisma) return;
  const existingRelationships = await prisma.relationship.findMany({
    where: { diagramId },
    select: { id: true },
  });

  const existingRelIds = new Set(existingRelationships.map(r => r.id));
  const newRelIds = new Set(relationships.map((r: any) => r.id));

  const existingEntities = await prisma.entity.findMany({
    where: { diagramId },
    select: { id: true },
  });

  const existingEntityIds = new Set(existingEntities.map(e => e.id));
  const newEntityIds = new Set(entities.map((e: any) => e.id));
  const entitiesToDelete = Array.from(existingEntityIds).filter(id => !newEntityIds.has(id));
  let colsToDelete: string[] = [];
  const deletes: Prisma.PrismaPromise<unknown>[] = [];

  if (entities.length > 0) {
    await upsertEntities(entities, diagramId, write);

    const allColumns: any[] = [];
    const newColIds = new Set();
    const seenColIds = new Set();
    for (const entity of entities) {
      for (const col of entity.columns || []) {
        if (seenColIds.has(col.id)) continue;
        seenColIds.add(col.id);
        allColumns.push({ ...col, _entity_id: entity.id });
        newColIds.add(col.id);
      }
    }

    if (allColumns.length > 0) {
      await upsertColumns(allColumns, write);
    }

    // Client ids are built from the table name only, and these tables use the id as a
    // global primary key. Scope them to the entity so two diagrams never share a row.
    const allConstraints = entities.flatMap(entity =>
      (entity.constraints || []).map((constraint: any) => ({ ...constraint, id: scopeMetadataId(entity.id, constraint.id), _entity_id: entity.id }))
    );
    const allIndexes = entities.flatMap(entity =>
      (entity.indexes || []).map((index: any) => ({ ...index, id: scopeMetadataId(entity.id, index.id), _entity_id: entity.id }))
    );
    if (allConstraints.length > 0) await upsertTableConstraints(allConstraints, write);
    if (allIndexes.length > 0) await upsertTableIndexes(allIndexes, write);

    const keptEntityIds = Array.from(existingEntityIds).filter(id => newEntityIds.has(id));
    if (keptEntityIds.length > 0) {
      const existingColumns = await prisma.column.findMany({
        where: { entityId: { in: keptEntityIds } },
        select: { id: true },
      });
      const existingColIds = new Set(existingColumns.map((c: any) => c.id));
      colsToDelete = Array.from(existingColIds).filter(id => !newColIds.has(id)) as string[];
    }

    const existingConstraints = await prisma.tableConstraint.findMany({ where: { entityId: { in: Array.from(existingEntityIds) } }, select: { id: true } });
    const existingIndexes = await prisma.tableIndex.findMany({ where: { entityId: { in: Array.from(existingEntityIds) } }, select: { id: true } });
    const newConstraintIds = new Set(allConstraints.map((constraint: any) => constraint.id));
    const newIndexIds = new Set(allIndexes.map((index: any) => index.id));
    const constraintsToDelete = existingConstraints.map(item => item.id).filter(id => !newConstraintIds.has(id));
    const indexesToDelete = existingIndexes.map(item => item.id).filter(id => !newIndexIds.has(id));
    if (constraintsToDelete.length > 0) deletes.push(prisma.tableConstraint.deleteMany({ where: { id: { in: constraintsToDelete } } }));
    if (indexesToDelete.length > 0) deletes.push(prisma.tableIndex.deleteMany({ where: { id: { in: indexesToDelete } } }));
  }

  if (relationships.length > 0) {
    await upsertRelationships(relationships, diagramId, write);
  }

  const relsToDelete = Array.from(existingRelIds).filter(id => !newRelIds.has(id));
  if (relsToDelete.length > 0) deletes.push(prisma.relationship.deleteMany({ where: { id: { in: relsToDelete } } }));
  if (colsToDelete.length > 0) deletes.push(prisma.column.deleteMany({ where: { id: { in: colsToDelete } } }));
  if (entitiesToDelete.length > 0) {
    deletes.push(
      prisma.tableConstraint.deleteMany({ where: { entityId: { in: entitiesToDelete } } }),
      prisma.tableIndex.deleteMany({ where: { entityId: { in: entitiesToDelete } } }),
      prisma.column.deleteMany({ where: { entityId: { in: entitiesToDelete } } }),
      prisma.entity.deleteMany({ where: { id: { in: entitiesToDelete } } }),
    );
  }
  if (deletes.length > 0) await write(deletes);
}
