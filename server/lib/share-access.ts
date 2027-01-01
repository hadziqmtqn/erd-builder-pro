import type { Request, Response } from "express";

import { canAccessTeam } from "../routes/teams/service.js";
import { isLocalPostgres } from "./config.js";
import { prisma } from "./prisma.js";
import { resolveRequestUserId } from "./session-user.js";

/**
 * Whether the visitor of a public link created the file, so its access token and expiry do not stop them (BUG-142).
 * A creator who can no longer open the file's Team is treated like any other visitor.
 */
export async function isShareOwner(
  req: Request,
  file: { userId?: string | null; projectId?: number | bigint | null },
): Promise<boolean> {
  const userId = await resolveRequestUserId(req);
  if (!userId || userId !== file.userId) return false;
  if (!isLocalPostgres() || file.projectId == null) return true;
  const project = await (prisma as any).project.findUnique({ where: { id: Number(file.projectId) }, select: { teamId: true } });
  return !project?.teamId || canAccessTeam(project.teamId, userId, false);
}

const NOT_DELETED = { OR: [{ isDeleted: false }, { isDeleted: null }] };

/**
 * The database filter for files that a public link may open; `isPubliclyShared` is the same rule for a loaded file.
 * With it, a private file is never loaded, so refusing it takes no longer than a wrong address (BUG-228).
 */
export const PUBLICLY_SHARED = {
  isPublic: true,
  AND: [NOT_DELETED, { OR: [{ projectId: null }, { project: NOT_DELETED }] }],
};

/**
 * Whether a public link may say anything about the file. A private file, a link that was switched off, a file in the
 * Trash and a file whose Project was deleted are all refused, for the creator too. Check this before the expiry and the
 * access token, and answer with `publicFileNotFound`.
 */
export function isPubliclyShared<T extends { isPublic?: boolean | null; isDeleted?: boolean | null; project?: { isDeleted?: boolean | null } | null }>(
  file: T | null | undefined,
): file is T {
  return Boolean(file?.isPublic && !file.isDeleted && !file.project?.isDeleted);
}

/** The one answer for every file that is not shared and for a wrong address, so nobody learns which files exist (BUG-228). */
export function publicFileNotFound(res: Response): void {
  res.status(404).json({ error: "Document not found" });
}
