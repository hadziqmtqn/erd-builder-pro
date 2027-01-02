import type { Prisma } from "@prisma/client";
import { deleteEntityRevisions } from "../../lib/entity-history.js";
import { cleanUpDeleted, holdInTrash } from "../../lib/hold-in-trash.js";
import { prisma } from "../../lib/prisma.js";

/** Deletes an ERD with its tables. False when the ERD is not in the Trash any more; then all of it stays (ERD-014.22). */
export async function deleteTrashedDiagram(diagramId: number): Promise<boolean> {
  const isDeleted = await prisma!.$transaction(async (tx) => {
    if (!await holdInTrash(tx.diagram, diagramId)) return false;
    await deleteDiagramRows(tx, diagramId);
    return true;
  });
  if (isDeleted) await cleanUpDeleted(deleteEntityRevisions("diagrams", [diagramId]));
  return isDeleted;
}

async function deleteDiagramRows(tx: Prisma.TransactionClient, diagramId: number) {
  await tx.relationship.deleteMany({ where: { diagramId } });
  const entities = await tx.entity.findMany({
    where: { diagramId },
    select: { id: true },
  });
  const entityIds = entities.map(e => e.id);
  if (entityIds.length > 0) {
    await tx.column.deleteMany({ where: { entityId: { in: entityIds } } });
  }
  await tx.entity.deleteMany({ where: { diagramId } });
  await tx.diagram.deleteMany({ where: { id: diagramId } });
}
