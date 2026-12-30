import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ auth: {} as { user: object | null; isGuest: boolean }, shown: [] as unknown[] }));
vi.mock('react', () => ({
  useCallback: (fn: unknown) => fn,
  // The first render of a page that was just opened or reloaded.
  useEffect: (run: () => void) => { run(); },
  useState: (initial: unknown) => [initial, (next: unknown) => { app.shown.push(next); }],
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => app.auth }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), apiFetch: vi.fn() }));

import { apiFetch } from '@/lib/api';
import { useConnections, useDbAccounts, useDbCatalogs } from './useConnections';

const saved = [{ id: 1, name: 'Shop' }];
const lists = [
  ['accounts', '/api/accounts', useDbAccounts],
  ['databases', '/api/catalogs', useDbCatalogs],
  ['old connections', '/api/connections', useConnections],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  app.auth = { user: { id: 1 }, isGuest: false };
  app.shown = [];
  vi.mocked(apiFetch).mockImplementation(async () => Response.json(saved));
});
afterEach(() => vi.unstubAllGlobals());

describe.each(lists)('the saved %s after a reload', (_name, url, useList) => {
  it.each([
    ['Desktop', { __TAURI_INTERNALS__: {} }],
    ['the CLI', { ERD_INSTALL_MODE: 'cli' }],
  ])('are loaded in %s', async (_app, page) => {
    vi.stubGlobal('window', page);
    useList();

    expect(vi.mocked(apiFetch).mock.calls).toEqual([[url]]);
    await vi.waitFor(() => expect(app.shown).toContainEqual(saved));
  });

  it.each([
    ['Web and Cloud', {}],
    ['Docker', { ERD_INSTALL_MODE: 'docker' }],
  ])('are never asked for in %s, where the server has no DB Client', (_app, page) => {
    vi.stubGlobal('window', page);
    useList();

    expect(apiFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['a guest', { user: { id: 'guest' }, isGuest: true }],
    ['a visitor who is not signed in yet', { user: null, isGuest: false }],
  ])('are not asked for by %s in the CLI', (_visitor, auth) => {
    vi.stubGlobal('window', { ERD_INSTALL_MODE: 'cli' });
    app.auth = auth;
    useList();

    expect(apiFetch).not.toHaveBeenCalled();
  });
});
