import { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { handleError } from "../../lib/utils.js";
import { findByName, SEARCH_TYPES, type SearchType } from "./find.js";
import * as service from "./service.js";

const isSearchType = (value: unknown): value is SearchType => (SEARCH_TYPES as readonly unknown[]).includes(value);

export async function list(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    const query = String(req.query.q || "").trim();
    if (query.length > 100) {
      res.status(400).json({ error: "Search query is too long" });
      return;
    }
    const type: unknown = req.query.type;
    if (type !== undefined && !isSearchType(type)) {
      res.status(400).json({ error: "Unknown type" });
      return;
    }
    const data = await findByName((req as any).user.id, query, type);
    res.json({ data });
  } catch (err: any) {
    handleError(res, err, "Failed to search workspace");
  }
}

export async function listFiles(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    const data = await service.listMentionFiles((req as any).user.id);
    res.json({ data });
  } catch (err: any) {
    handleError(res, err, "Failed to list workspace files");
  }
}

export async function recent(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    const data = await service.listRecentFiles((req as any).user.id);
    res.json({ data });
  } catch (err: any) {
    handleError(res, err, "Failed to load recent files");
  }
}
