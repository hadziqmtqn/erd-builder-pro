import { Router, type Request, type Response } from "express";
import { logger } from "../../lib/logger.js";
import { authenticate } from "../../lib/middleware.js";
import { canPinFiles, isPinType, listPins, pinFile, unpinFile } from "./service.js";

const router = Router();
const notFound = (res: Response) => res.status(404).json({ error: "Resource not found" });
const userIdOf = (req: Request): string => (req as any).user.id;

/** Runs one request; `label` only goes to the log. */
const answer = (label: string, run: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  if (!canPinFiles()) return notFound(res);
  res.setHeader("Cache-Control", "private, no-store");
  try {
    await run(req, res);
  } catch (error) {
    logger.error({ err: error instanceof Error ? error.message : error }, `[Pins] ${label} failed`);
    res.status(500).json({ error: "Internal Server Error" });
  }
};

router.get("/", authenticate, answer("list", async (req, res) => res.json({ data: await listPins(userIdOf(req)) })));

router.put("/:type/:file", authenticate, answer("pin", async (req, res) => {
  const { type, file } = req.params as Record<string, string>;
  const pin = isPinType(type) ? await pinFile(type, file, userIdOf(req)) : null;
  return pin ? res.json(pin) : notFound(res);
}));

router.delete("/:type/:file", authenticate, answer("unpin", async (req, res) => {
  const { type, file } = req.params as Record<string, string>;
  if (isPinType(type)) await unpinFile(type, file, userIdOf(req));
  return res.json({ success: true });
}));

export default router;
