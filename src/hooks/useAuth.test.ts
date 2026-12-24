import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, authenticated: [] as unknown[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
  useRef: (value: unknown) => ({ current: value }),
  useState: (initial: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.slots)) hooks.slots[slot] = initial;
    return [hooks.slots[slot], (next: any) => {
      hooks.slots[slot] = typeof next === 'function' ? next(hooks.slots[slot]) : next;
      if (slot === 0) hooks.authenticated.push(hooks.slots[slot]);
    }];
  },
}));
vi.mock('../lib/api', () => ({
  ACTIVE_TEAM_KEY: 'active_team', apiFetch: vi.fn(), clearAuthToken: vi.fn(), isInstalledApp: () => false, setAuthToken: vi.fn(),
}));
vi.mock('../lib/localPersistence', () => ({ setDraftOwner: vi.fn() }));
vi.mock('./useTeams', () => ({ seedActiveTeamId: vi.fn() }));

import { apiFetch } from '../lib/api';
import { AuthProvider } from './useAuth';

let session: Map<string, string>;
function auth() {
  hooks.cursor = 0;
  return (AuthProvider({ children: null }) as any).props.value;
}
const me = (body: unknown) => vi.mocked(apiFetch).mockResolvedValue({ ok: true, status: 200, json: async () => body } as Response);

beforeEach(() => {
  vi.clearAllMocks();
  hooks.slots = [];
  hooks.authenticated = [];
  session = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => { session.set(key, value); },
    removeItem: (key: string) => { session.delete(key); },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('Playground sign-in (ERD-012.1)', () => {
  it('makes every visitor a guest without passing through the login page', async () => {
    me({ authenticated: false, playground_mode: true });
    await auth().checkAuth();

    expect(auth()).toMatchObject({ isAuthenticated: true, isGuest: true, isPlayground: true, user: { id: 'guest' } });
    expect(hooks.authenticated).toEqual([true]);
    expect(vi.mocked(apiFetch).mock.calls).toEqual([['/api/me']]);
  });

  it('stays the Playground after a reload without asking the server', async () => {
    session.set('auth_mode', 'guest').set('playground_mode', 'true');
    await auth().checkAuth();

    expect(auth()).toMatchObject({ isAuthenticated: true, isGuest: true, isPlayground: true });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('shows the login page when the server is not a Playground', async () => {
    me({ authenticated: false });
    await auth().checkAuth();

    expect(auth()).toMatchObject({ isAuthenticated: false, isGuest: false, isPlayground: false, user: null });
    expect(session.size).toBe(0);
  });

  it('does not turn the Guest mode of the login page into the Playground', async () => {
    session.set('auth_mode', 'guest');
    await auth().checkAuth();
    expect(auth()).toMatchObject({ isGuest: true, isPlayground: false });
  });
});
