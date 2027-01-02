import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { elements, run, step } from '@/lib/testing-react';

const api = vi.hoisted(() => ({ apiFetch: vi.fn(), setAuthToken: vi.fn(), mode: 'desktop' }));
vi.mock('@/lib/api', () => ({ apiFetch: api.apiFetch, setAuthToken: api.setAuthToken, getInstallMode: () => api.mode }));
const tauri = vi.hoisted(() => ({ appLogDir: vi.fn(), homeDir: vi.fn() }));
vi.mock('@tauri-apps/api/path', () => tauri);

import { Connecting, StartFailed } from '@/components/entry/StartScreens';
import { InstalledAppStart } from './InstalledAppStart';

const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
const noAnswer = async () => { throw new TypeError('Failed to fetch'); };
const notReady = answer(503, { db_ready: false, db_error: false });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
  api.apiFetch.mockReset();
  api.mode = 'desktop';
  tauri.appLogDir.mockResolvedValue('C:\\Users\\Rani\\AppData\\Local\\com.erdbuilderpro.app\\logs');
  tauri.homeDir.mockResolvedValue('C:\\Users\\Rani');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function start() {
  const onLogin = vi.fn();
  // A new function with every render, as `App` gives it.
  const screen = await run(() => InstalledAppStart({ onLogin: user => onLogin(user) }));
  return { onLogin, get tree() { return screen.result.current as ReactElement; }, again: screen.render, pass: (ms: number) => step(() => vi.advanceTimersByTimeAsync(ms)) };
}
/** What the failed start says, from the component that the failure of this mode returns. */
async function failure(tree: ReactElement) {
  const screen = await run(() => (tree.type as (props: unknown) => ReactElement)(tree.props));
  return elements(screen.result.current).find(element => element.type === StartFailed)!.props;
}

describe('ERD-014.23 start of Desktop and the CLI', () => {
  it('signs in as soon as the local server can', async () => {
    api.apiFetch.mockImplementationOnce(noAnswer).mockImplementationOnce(notReady)
      .mockImplementation(answer(200, { authenticated: true, token: 't', user: { id: 'u1' } }));
    const screen = await start();
    expect(screen.tree.type).toBe(Connecting);
    await screen.pass(2000);
    expect(api.setAuthToken).toHaveBeenCalledWith('t');
    expect(screen.onLogin).toHaveBeenCalledExactlyOnceWith({ id: 'u1' });
    await screen.pass(5000);
    expect(api.apiFetch).toHaveBeenCalledTimes(3);
  });

  it('gives a slow server twenty attempts, then says that it did not answer', async () => {
    api.apiFetch.mockImplementation(noAnswer);
    const screen = await start();
    await screen.pass(18_500);
    expect(screen.tree.type).toBe(Connecting);
    await screen.pass(1000);
    expect(api.apiFetch).toHaveBeenCalledTimes(20);
    expect(await failure(screen.tree)).toMatchObject({
      cause: 'The local server did not answer.',
      logFile: 'C:\\Users\\Rani\\AppData\\Local\\com.erdbuilderpro.app\\logs\\server-startup.log',
    });
  });

  it('does not start the attempts again when the app renders again', async () => {
    api.apiFetch.mockImplementation(noAnswer);
    const screen = await start();
    await screen.pass(10_000);
    await screen.again();
    await screen.pass(9_500);
    expect(screen.tree.type).not.toBe(Connecting);
    expect(api.apiFetch).toHaveBeenCalledTimes(20);
  });

  it('stops at once when the database driver cannot load', async () => {
    api.apiFetch.mockImplementation(answer(503, { db_ready: false, db_error: true }));
    const screen = await start();
    expect(api.apiFetch).toHaveBeenCalledOnce();
    expect(await failure(screen.tree)).toMatchObject({ cause: 'The local database could not be opened.' });
  });

  it('keeps the usual log folder when the app cannot tell it', async () => {
    tauri.appLogDir.mockRejectedValue(new Error('not allowed'));
    api.apiFetch.mockImplementation(answer(503, { db_error: true }));
    expect((await failure((await start()).tree)).logFile).toBe('%LOCALAPPDATA%\\com.erdbuilderpro.app\\logs\\server.log');
  });

  it('sends a CLI user to the files of the CLI', async () => {
    api.mode = 'cli';
    api.apiFetch.mockImplementation(noAnswer);
    const screen = await start();
    await screen.pass(20_000);
    expect(await failure(screen.tree)).toEqual({
      cause: 'The CLI server did not answer.',
      whatToDo: 'Restart the CLI. If this happens again, open the newest server log.',
      logFile: '%USERPROFILE%\\.erdbpro\\logs\\server-*.log',
    });
  });
});
