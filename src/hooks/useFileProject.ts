import { useState } from 'react';
import { findAddableProject } from '@/lib/project-lookup';
import { preselectedProject } from '@/lib/sqlite-db-client';

/** A file without a chosen Project goes here, as for the other file types (ERD-007.6). */
const DEFAULT_PROJECT = 'General';

export interface FileProjectOptions {
  /** The Projects that the user can add files to. */
  projects: { id: number | string; name?: string | null }[];
  /** The open Project. It can come in later than the dialog, when its page was only just opened. */
  defaultProjectId: string | null;
  /** The Project of this name, which is made when there is none (BUG-134). */
  onProjectCreate: (name: string) => Promise<{ id: number | string } | null>;
}

export interface FileProject {
  /** `none` for the default Project while it is not there yet. */
  value: string;
  items: { value: string; label: string }[];
  choose: (projectId: string) => void;
  /** The id of the chosen Project. The default one is made first when a file needs it. */
  resolve: () => Promise<string | null>;
}

/** The Project of a file that is about to be made. */
export function useFileProject({ projects, defaultProjectId, onProjectCreate }: FileProjectOptions): FileProject {
  const [chosen, choose] = useState<string | null>(null);
  const general = findAddableProject(projects, DEFAULT_PROJECT);
  const offered = preselectedProject(chosen ?? defaultProjectId, projects);
  const value = offered === 'none' && general ? String(general.id) : offered;
  return {
    value, choose,
    items: [...(general ? [] : [{ value: 'none', label: DEFAULT_PROJECT }]), ...projects.map(project => ({ value: String(project.id), label: project.name || 'Untitled' }))],
    resolve: async () => {
      if (value !== 'none') return value;
      const made = await onProjectCreate(DEFAULT_PROJECT).catch(() => null);
      return made ? String(made.id) : null;
    },
  };
}
