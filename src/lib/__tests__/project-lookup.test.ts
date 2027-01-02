import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ apiFetch: vi.fn() }));
const storage = vi.hoisted(() => ({ getAllResources: vi.fn() }));
vi.mock('../api', () => api);
vi.mock('../localPersistence', () => ({ localPersistence: storage }));

import { findAddableProject, findOrCreateProject, loadSelectableProjects, offeredProjects } from '../project-lookup';

const general = { id: 1, name: 'General' };

describe('BUG-134 project lookup', () => {
  beforeEach(() => {
    api.apiFetch.mockReset();
    storage.getAllResources.mockReset();
  });

  it('matches a name without case and surrounding spaces', () => {
    expect(findAddableProject([{ id: 2, name: 'Work' }, general], '  general ')).toBe(general);
  });

  it('never matches a Project the user cannot add files to, or one that is deleted', () => {
    expect(findAddableProject([{ id: 3, name: 'General', can_add_files: false }], 'General')).toBeUndefined();
    expect(findAddableProject([{ id: 4, name: 'General', is_deleted: true }], 'General')).toBeUndefined();
    expect(findAddableProject([general], '   ')).toBeUndefined();
  });

  it('offers the Projects of the sidebar while the selectable ones are missing', () => {
    const shop = { id: 4, name: 'Shop' }, closed = { id: 5, name: 'Closed', can_add_files: false };
    expect(offeredProjects([], [shop, closed, { id: 6, name: 'Gone', is_deleted: true }])).toEqual([shop]);
    expect(offeredProjects([general, closed], [shop])).toEqual([general]);
  });

  it('reads the list again and returns the existing Project instead of creating a second one', async () => {
    const create = vi.fn();
    // The dialog may still hold an empty list (Guest Mode before BUG-134, or a list not loaded yet).
    const result = await findOrCreateProject('General', { load: async () => [general], fallback: [], create });
    expect(result).toEqual({ project: general, existed: true });
    expect(create).not.toHaveBeenCalled();
  });

  it('falls back to the list it holds when the fresh one cannot be read, and creates only when nothing matches', async () => {
    const created = { id: 7, name: 'Billing' };
    const create = vi.fn().mockResolvedValue(created);
    expect(await findOrCreateProject('General', { load: async () => null, fallback: [general], create })).toEqual({ project: general, existed: true });
    expect(await findOrCreateProject(' Billing ', { load: async () => [general], fallback: [], create })).toEqual({ project: created, existed: false });
    expect(create).toHaveBeenCalledWith('Billing');
  });

  it('loads Guest Projects from local storage, without the deleted ones and without calling the API', async () => {
    storage.getAllResources.mockResolvedValue([general, { id: 5, name: 'Old', is_deleted: true }]);
    expect(await loadSelectableProjects(true)).toEqual([general]);
    expect(storage.getAllResources).toHaveBeenCalledWith('project');
    expect(api.apiFetch).not.toHaveBeenCalled();
  });

  it('loads signed-in Projects from the selectable endpoint and reports a failed request as null', async () => {
    api.apiFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ data: [general] }) });
    expect(await loadSelectableProjects(false)).toEqual([general]);
    expect(api.apiFetch).toHaveBeenCalledWith('/api/projects/selectable');
    api.apiFetch.mockResolvedValueOnce({ ok: false });
    expect(await loadSelectableProjects(false)).toBeNull();
    api.apiFetch.mockRejectedValueOnce(new Error('offline'));
    expect(await loadSelectableProjects(false)).toBeNull();
  });
});
