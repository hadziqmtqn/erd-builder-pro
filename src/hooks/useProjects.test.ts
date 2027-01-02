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
  ['deleteProject', '/api/projects/1', 'DELETE'],
] as const;

describe.each(actions)('BUG-139 %s', (action, url, method) => {
  it('shows why the server refused and keeps the Project in the list', async () => {
    vi.mocked(apiFetch).mockResolvedValue(answer(403, { error: reason }));

    expect(await render()[action](1)).toBe(reason);

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith(url, { method });
    expect(toast.success).not.toHaveBeenCalled();
    expect(ids()).toEqual([1, 2]);
  });

  it.each([
    ['the server is unreachable', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the answer has no message', () => Promise.resolve({ ok: false, status: 502, json: () => Promise.reject(new SyntaxError()) } as Response)],
  ])('still says it failed when %s', async (_case, response) => {
    vi.mocked(apiFetch).mockImplementation(response);

    expect(await render()[action](1)).toMatch(/again\.$/);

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
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('never asks the server in Guest mode', async () => {
    vi.mocked(localPersistence.getResource).mockResolvedValue({ id: 1, name: 'Shared' } as any);
    expect(await render(true).deleteProject(1)).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
