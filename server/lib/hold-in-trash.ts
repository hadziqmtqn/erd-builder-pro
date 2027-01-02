import { logger } from "./logger.js";

/**
 * Call first in the transaction that deletes an item for good, before any row that belongs to it. False when the item is
 * not in the Trash any more. The write changes nothing, but it locks the row, so a restore at the same moment either
 * came before it or has to wait until the item is gone.
 */
export async function holdInTrash(table: { updateMany: (args: any) => PromiseLike<{ count: number }> }, id: number): Promise<boolean> {
  return (await table.updateMany({ where: { id, isDeleted: true }, data: { isDeleted: true } })).count > 0;
}

/** What is left to clean up once an item is gone. A part that fails is logged: it must not make the delete look failed, or stop the other parts. */
export async function cleanUpDeleted(...parts: Array<Promise<unknown>>): Promise<void> {
  for (const part of await Promise.allSettled(parts)) {
    if (part.status === "rejected") logger.error({ err: part.reason }, "[Trash] cleanup after a delete failed");
  }
}
