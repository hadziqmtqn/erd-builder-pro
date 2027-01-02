import { apiFetch } from './api';
import { localPersistence } from './localPersistence';

type ProjectLike = { id: number | string; name?: string | null; can_add_files?: boolean; is_deleted?: boolean };

/** Project names are compared without case and surrounding spaces, so "General" and " general " are one Project. */
export function normalizeProjectName(name: string | null | undefined): string {
  return String(name ?? '').trim().toLowerCase();
}

/**
 * The Project called `name` that the user can add files to, if there is one. A view-only Project with that name is not
 * a destination for new files, so it never matches (BUG-056).
 */
export function findAddableProject<T extends ProjectLike>(projects: T[], name: string): T | undefined {
  const wanted = normalizeProjectName(name);
  if (!wanted) return undefined;
  return projects.find((project) => !project.is_deleted && project.can_add_files !== false && normalizeProjectName(project.name) === wanted);
}

/**
 * The Projects to offer for a new file. While the selectable ones are not loaded, or could not be, those of the sidebar
 * stand in, or the file of an open Project would go to another one.
 */
export const offeredProjects = <T extends ProjectLike>(selectable: T[], listed: T[]): T[] =>
  (selectable.length ? selectable : listed).filter(project => !project.is_deleted && project.can_add_files !== false);

/**
 * The Projects a new file can go to. Guest Mode keeps them in local storage, which, unlike the sidebar list, is never
 * narrowed by a search. `null` means the list could not be read.
 */
export async function loadSelectableProjects(isGuest: boolean): Promise<any[] | null> {
  try {
    if (isGuest) return (await localPersistence.getAllResources('project')).filter((project: ProjectLike) => !project.is_deleted);
    const response = await apiFetch('/api/projects/selectable');
    if (!response.ok) return null;
    const body = await response.json();
    return Array.isArray(body.data) ? body.data : [];
  } catch {
    return null;
  }
}

/**
 * Returns the addable Project called `name`, creating it only when there is none (BUG-134). The list is read again at
 * the moment of the request, because the one a dialog holds can be empty or out of date.
 */
export async function findOrCreateProject<T extends ProjectLike>(
  name: string,
  options: { load: () => Promise<T[] | null>; fallback: T[]; create: (name: string) => Promise<T | null> },
): Promise<{ project: T | null; existed: boolean }> {
  const candidates = (await options.load()) ?? options.fallback;
  const existing = findAddableProject(candidates, name);
  if (existing) return { project: existing, existed: true };
  return { project: await options.create(name.trim()), existed: false };
}
