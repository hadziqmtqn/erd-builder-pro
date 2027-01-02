import type { PaneFile } from './file-panes';

export interface KnownFile { title: string; projectId: string | null }
interface FileRow { id?: unknown; uid?: unknown; title?: string | null; name?: string | null; project_id?: unknown; projectId?: unknown; project?: { id?: unknown } | null }

/** The names that a list on this page already showed. Kept in memory only, so nothing stays behind on a shared computer. */
const files = new Map<string, KnownFile>();
const keyOf = (type: PaneFile['type'], id: unknown) => `${type}:${String(id)}`;

/** A list tells which files it shows, so that the name of one is there at once when it opens, before its content arrives. */
export function rememberFiles(type: PaneFile['type'], rows: readonly FileRow[]): void {
  for (const row of rows) {
    const title = row.title || row.name;
    if (!title) continue;
    const projectId = row.project_id ?? row.projectId ?? row.project?.id;
    const file = { title, projectId: projectId == null ? null : String(projectId) };
    for (const id of [row.uid, row.id]) if (id != null) files.set(keyOf(type, id), file);
  }
}

export const knownFile = (type: PaneFile['type'], id: string): KnownFile | undefined => files.get(keyOf(type, id));
export const forgetKnownFiles = (): void => { files.clear(); };
