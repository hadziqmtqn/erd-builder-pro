import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ api: vi.fn(), pending: [] as any[], setters: [] as any[] }));
vi.mock('react', () => ({
  useState: (value: unknown) => { const set = vi.fn(); mocks.setters.push(set); return [value, set]; },
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useEffect: (run: () => void) => { run(); },
}));
vi.mock('../lib/api', () => ({ apiFetch: mocks.api }));
vi.mock('../lib/localPersistence', () => ({ localPersistence: {
  getAllPendingSyncs: async () => [...mocks.pending],
  rebaseDraft: async (sent: any, data: string, base_version: number) => {
    mocks.pending = mocks.pending.map(draft => draft.id === sent.id ? { ...draft, data, base_version } : draft);
    return true;
  },
  markSynced: async (sent: any) => { mocks.pending = mocks.pending.filter(draft => draft.id !== sent.id); },
} }));
vi.mock('../lib/diagramVersioning', () => ({
  getCachedDiagramVersion: async () => 1, updateCachedDiagramVersion: async () => {}, clearCachedDiagramVersion: vi.fn(),
  documentVersionKey: (type: string, id: string) => `${type}:${id}`, followRenames: async (_key: string, version: number) => version,
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

import { useSyncService } from './useSyncService';

const note = (id: string) => ({ type: 'notes', id, updated_at: 1, base_version: 1, data: JSON.stringify({ title: id, content: '<p>Text</p>' }) });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('BUG-200 goes on sending a draft that failed when the same round had to send another draft twice', async () => {
  mocks.pending = [note('broken'), note('commented')];
  let isDown = true;
  mocks.api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (!init) return Response.json({ title: 'commented', content: '<p data-comment-anchor-id="a">Text</p>', version: 2 });
    if (isDown || path.endsWith('/broken')) return Response.json({}, { status: 500 });
    return JSON.parse(String(init.body)).expectedVersion === 2 ? Response.json({ version: 3 }) : Response.json({}, { status: 409 });
  });
  const sent = () => mocks.api.mock.calls.filter(([path, init]) => init && path.endsWith('/broken')).length;
  useSyncService(true);
  await vi.advanceTimersByTimeAsync(3000); // the first upload starts after 2 s
  isDown = false;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(mocks.pending.map(({ id }) => id)).toEqual(['broken']);
  const before = sent();
  await vi.advanceTimersByTimeAsync(31_000);
  expect(sent()).toBe(before + 1);
  expect(mocks.setters[1]).toHaveBeenLastCalledWith(true);
});
