import { apiFetch } from './api';
import type { PaneFile } from './file-panes';
import type { FileTypeKey } from './file-types';
import { searchGuestFiles } from './guest-files';
import { rememberFiles } from './known-files';
import type { SearchFilter } from './search-groups';

export interface FoundFile {
  type: FileTypeKey;
  uid: string;
  name: string;
  /** Null for a file without a Project. */
  project: { id: string; name: string } | null;
  updatedAt: string | undefined;
}
export interface FoundProject { uid: string; name: string; files: number }
export interface SearchAnswer { files: FoundFile[]; projects: FoundProject[] }

function readAnswer(rows: any[]): SearchAnswer {
  const answer: SearchAnswer = { files: [], projects: [] };
  for (const row of rows) {
    const uid = String(row.uid ?? row.id);
    const name = row.name || 'Untitled';
    if (row.type === 'workspace') { answer.projects.push({ uid, name, files: row.file_count ?? 0 }); continue; }
    const project = row.workspace ? { id: String(row.workspace.id), name: row.workspace.name || 'Untitled' } : null;
    answer.files.push({ type: row.type, uid, name, project, updatedAt: row.updated_at ?? undefined });
    // The tab and the row of the file have its name at once when it opens.
    if (row.type !== 'db-client') rememberFiles(row.type as PaneFile['type'], [{ ...row, project_id: project?.id }]);
  }
  return answer;
}

/** The names that fit, or without a query the files that changed last. The server decides what this user may open. */
export async function askSearch(query: string, filter: SearchFilter, isGuest: boolean, signal: AbortSignal): Promise<SearchAnswer> {
  const type = filter === 'all' ? undefined : filter;
  if (isGuest) return readAnswer(await searchGuestFiles(query, type));
  const params = new URLSearchParams({ q: query, ...(type && { type }) });
  const response = await apiFetch(`/api/search?${params}`, { signal });
  if (!response.ok) throw new Error(`Search answered ${response.status}`);
  const { data } = await response.json();
  return readAnswer(Array.isArray(data) ? data : []);
}
