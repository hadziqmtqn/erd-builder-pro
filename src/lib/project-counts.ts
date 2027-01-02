import { useSyncExternalStore } from 'react';
import { apiFetch } from './api';
import { ChangeSignal } from './change-signal';
import { countGuestFiles } from './guest-files';
import { ScopedLoader } from './scoped-loader';

export interface ProjectCount { files: number; updatedAt: string | null }
/** By Project id, with "null" for the files that are in no Project. */
export type ProjectCounts = Record<string, ProjectCount>;

const signal = new ChangeSignal();
let counts: ProjectCounts | null = null;
const show = (next: ProjectCounts | null) => { counts = next; signal.emit(); };

const loader = new ScopedLoader<ProjectCounts>({
  load: async isGuest => {
    if (isGuest) return countGuestFiles();
    const response = await apiFetch('/api/projects/file-counts');
    if (!response.ok) throw new Error('Failed to count project files');
    const body = await response.json() as { counts: Record<string, { files: number; updated_at: string | null }> };
    return Object.fromEntries(Object.entries(body.counts).map(([id, { files, updated_at }]) => [id, { files, updatedAt: updated_at }]));
  },
  show,
});

/** Starts or stops counting for a user in a workspace; null for nobody. */
export const followProjectCounts = loader.follow;
/** After files were added, moved or deleted. What is on screen stays until the answer is there. */
export const reloadProjectCounts = loader.reload;

/** Null while it is not known yet: then no number is shown, because zero would mean that there are none. */
export const useProjectCounts = (): ProjectCounts | null => useSyncExternalStore(signal.subscribe, () => counts, () => null);
/** A Project without an entry has no files. */
export const countOf = (all: ProjectCounts | null, projectId: string | number): ProjectCount | null =>
  all && (all[String(projectId)] ?? { files: 0, updatedAt: null });
