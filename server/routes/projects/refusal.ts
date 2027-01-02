import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { projectScopeWhere } from "../../lib/team-scope.js";

/** Why a Project and its files may not be deleted, restored or purged. It never says which file is in the way. */
export type ProjectRefusal = "not_creator" | "member_files" | "member_files_in_trash";

/**
 * Only the creator may act on a whole Project, and only while every file in it is theirs (DATA-002). Files in the
 * Trash block too. A missing Project and someone else's Project give the same answer.
 */
export async function projectRefusal(projectId: number, userId: string, db: Pick<Prisma.TransactionClient, "project" | "diagram" | "note" | "drawing" | "flowchart"> | null = prisma): Promise<ProjectRefusal | null> {
  const project = await db?.project.findFirst({
    where: { id: projectId, ...projectScopeWhere(userId) },
    select: { userId: true },
  });
  if (!project || project.userId !== userId) return "not_creator";

  // Active files sort first, so a trashed hit means that type has no active one.
  const foreignFile = {
    where: { projectId, OR: [{ userId: { not: userId } }, { userId: null }] },
    select: { isDeleted: true },
    orderBy: { isDeleted: "asc" as const },
  };
  const found = (await Promise.all([
    db?.diagram.findFirst(foreignFile),
    db?.note.findFirst(foreignFile),
    db?.drawing.findFirst(foreignFile),
    db?.flowchart.findFirst(foreignFile),
  ])).filter(Boolean);
  if (found.length === 0) return null;
  return found.every(file => file.isDeleted) ? "member_files_in_trash" : "member_files";
}

/** Tells the user why the action was refused and what to do next, without naming a file (BUG-139). */
export function refusalMessage(action: "delete" | "restore" | "permanently delete", reason: ProjectRefusal): string {
  if (reason === "not_creator") return `Only the Project creator can ${action} this Project and its files.`;
  if (reason === "member_files") {
    return `This Project has files created by other members, so it can't be ${action}d. Ask them to move those files to another Project, or delete them permanently, then try again.`;
  }
  // A file cannot be restored while its Project is in the Trash, so deleting it is all its creator can do there.
  const fix = action === "delete" ? "restore and move those files, or delete them permanently" : "delete those files permanently";
  return `This Project still has other members' files in the Trash, so it can't be ${action}d. Ask them to ${fix}, then try again.`;
}
