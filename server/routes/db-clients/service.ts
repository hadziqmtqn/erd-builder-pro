import { prisma } from "../../lib/prisma.js";

/**
 * Deletes a DB Client file with the hidden ERD that older versions kept for it. Only rows of this app go: the database
 * that the file opens is never touched.
 */
export async function deleteDbClientForever(client: { id: number; legacyDiagramId?: number | null }, userId: string): Promise<void> {
  const diagramId = client.legacyDiagramId;
  await (prisma as any).$transaction(async (tx: any) => {
    await tx.dbClient.delete({ where: { id: client.id } });
    if (!diagramId) return;
    const entities = await tx.entity.findMany({ where: { diagramId }, select: { id: true } });
    const entityIds = entities.map((entity: { id: number }) => entity.id);
    await tx.relationship.deleteMany({ where: { diagramId } });
    await tx.sqlQuery.deleteMany({ where: { diagramId } });
    if (entityIds.length) await tx.column.deleteMany({ where: { entityId: { in: entityIds } } });
    await tx.entity.deleteMany({ where: { diagramId } });
    await tx.diagram.deleteMany({ where: { id: diagramId, userId, sourceType: "production_db" } });
  });
}
