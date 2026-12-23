import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0 }));
vi.mock('react', () => ({
  useCallback: (fn: unknown) => fn,
  useEffect: vi.fn(),
  useRef: (value: unknown) => ({ current: value }),
  useState: (initial: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.slots)) hooks.slots[slot] = initial;
    return [hooks.slots[slot], (next: any) => { hooks.slots[slot] = typeof next === 'function' ? next(hooks.slots[slot]) : next; }];
  },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('../lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('../lib/localPersistence', () => ({
  localPersistence: { getResource: vi.fn(), saveResource: vi.fn(), deleteResource: vi.fn(), getAllResources: vi.fn(async () => []) },
}));

import { apiFetch } from '../lib/api';
import { localPersistence } from '../lib/localPersistence';
import { useProjects } from './useProjects';

function render(isGuest = false) {
  hooks.cursor = 0;
  return useProjects(isGuest);
}
const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;
const ids = () => render().projects.map(project => project.id);
const reason = "This Project has files created by other members, so it can't be deleted.";

beforeEach(() => {
  vi.clearAllMocks();
  hooks.slots = [];
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  render().setProjects([{ id: 1, name: 'Shared' }, { id: 2, name: 'Mine' }] as any);
});
afterEach(() => vi.unstubAllGlobals());

const actions = [
  ['deleteProject', '/api/projects/1', 'DELETE', 'Could not move the Project to the Trash. Please try again.'],
  ['restoreProject', '/api/projects/1/restore', 'POST', 'Could not restore the Project. Please try again.'],
  ['deleteProjectPermanent', '/api/projects/1/permanent', 'DELETE', 'Could not permanently delete the Project. Please try again.'],
] as const;

describe.each(actions)('BUG-139 %s', (action, url, method, fallback) => {
  it('shows why the server refused and keeps the Project in the list', async () => {
    vi.mocked(apiFetch).mockResolvedValue(answer(403, { error: reason }));

    expect(await render()[action](1)).toBeFalsy();

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith(url, { method });
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(reason, { duration: 10000 });
    expect(toast.success).not.toHaveBeenCalled();
    expect(ids()).toEqual([1, 2]);
  });

  it.each([
    ['the server is unreachable', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the answer has no message', () => Promise.resolve({ ok: false, status: 502, json: () => Promise.reject(new SyntaxError()) } as Response)],
  ])('still says it failed when %s', async (_case, response) => {
    vi.mocked(apiFetch).mockImplementation(response);

    expect(await render()[action](1)).toBeFalsy();

    expect(toast.error).toHaveBeenCalledOnce();
    expect(toast.error.mock.calls[0][0]).toBe(fallback);
    expect(ids()).toEqual([1, 2]);
  });
});

describe('Project actions that go through', () => {
  it('moves the Project to the Trash and leaves it when it was open', async () => {
    vi.mocked(apiFetch).mockResolvedValue(answer(200, { success: true }));
    render().setActiveProjectId(1);

    expect(await render().deleteProject(1)).toBe(true);

    expect(ids()).toEqual([2]);
    expect(render().activeProjectId).toBeNull();
    expect(toast.success).toHaveBeenCalledWith('Project moved to trash');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('drops a permanently deleted Project from the list', async () => {
    vi.mocked(apiFetch).mockResolvedValue(answer(200, { success: true }));
    await render().deleteProjectPermanent(1);
    expect(ids()).toEqual([2]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('reloads the list after a restore', async () => {
    vi.mocked(apiFetch).mockResolvedValue(answer(200, { success: true, data: [] }));
    await render().restoreProject(1);
    expect(vi.mocked(apiFetch).mock.calls.map(([url]) => url)).toEqual(['/api/projects/1/restore', '/api/projects?limit=100&offset=0']);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('never asks the server in Guest mode', async () => {
    vi.mocked(localPersistence.getResource).mockResolvedValue({ id: 1, name: 'Shared' } as any);
    expect(await render(true).deleteProject(1)).toBe(true);
    await render(true).restoreProject(1);
    await render(true).deleteProjectPermanent(1);
    expect(apiFetch).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
