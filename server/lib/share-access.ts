import type { Request } from "express";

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
