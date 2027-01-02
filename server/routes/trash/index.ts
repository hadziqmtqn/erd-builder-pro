import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { logger } from "../../lib/logger.js";
import { authenticate } from "../../lib/middleware.js";
import { validate } from "../../lib/validation.js";
import { deleteItems, emptyTrash, restoreItems, undoRestore } from "./actions.js";
import { TRASH_TYPES } from "./kinds.js";
import { listTrash } from "./list.js";

const router = Router();
const userIdOf = (req: Request): string => (req as any).user.id;

const item = z.object({ type: z.enum(TRASH_TYPES), id: z.number().int().positive() });
const several = <T extends z.ZodTypeAny>(entry: T) => z.array(entry).min(1, "No items given").max(5000, "Too many items at once");
const restoreSchema = z.object({ items: several(item), with_projects: z.boolean().optional() });
const undoSchema = z.object({ items: several(item.extend({ deleted_at: z.coerce.date().nullable() })) });
const deleteSchema = z.object({ items: several(item) });

/** Runs one request; `label` only goes to the log and to the message. */
const answer = (label: string, run: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    await run(req, res);
  } catch (error) {
    logger.error({ err: error instanceof Error ? error.message : error }, `[Trash] ${label} failed`);
    res.status(500).json({ error: `Failed to ${label}` });
  }
};

router.get("/", authenticate, answer("load the Trash", async (req, res) => res.json(await listTrash(userIdOf(req)))));

router.post("/restore", authenticate, validate(restoreSchema), answer("restore", async (req, res) =>
  res.json(await restoreItems(userIdOf(req), req.body.items, req.body.with_projects === true))));

router.post("/undo", authenticate, validate(undoSchema), answer("undo the restore", async (req, res) => {
  const items = req.body.items.map(({ deleted_at, ...rest }: any) => ({ ...rest, deletedAt: deleted_at }));
  return await undoRestore(userIdOf(req), items)
    ? res.json({ success: true })
    : res.status(409).json({ error: "These items have changed since, so they stay where they are." });
}));

router.post("/delete", authenticate, validate(deleteSchema), answer("delete", async (req, res) =>
  res.json(await deleteItems(userIdOf(req), req.body.items))));

router.delete("/", authenticate, answer("empty the Trash", async (req, res) => {
  const before = typeof req.query.before === "string" ? new Date(req.query.before) : null;
  if (before && Number.isNaN(before.getTime())) return res.status(400).json({ error: "Invalid date" });
  return res.json(await emptyTrash(userIdOf(req), before));
}));

export default router;
