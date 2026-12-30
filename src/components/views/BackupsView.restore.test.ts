import { act, Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const told = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), loading: vi.fn(() => 'toast') }));
vi.mock('sonner', () => ({ toast: told }));
const user = vi.hoisted(() => ({ id: 'user-1' }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user }) }));
vi.mock('@/lib/localPersistence', () => ({ localPersistence: { clearAllPendingSyncs: async () => {} } }));

import { BackupsView } from './BackupsView';

const BACKUP = {
  id: 'backup-1', name: 'Backup_20261230_0700', download_url: '', file_path: '/backups/backup-1.sql.gz',
  created_at: '2026-12-30T00:00:00.000Z', status: 'completed', file_size: 1024, destinations: 'local',
};

function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}

let drawn: ReactElement<any>[] = [];
/** The real page in real React. Its elements are read, not drawn, because there is no DOM here. */
function Page() {
  drawn = elements(BackupsView());
  return null;
}
const button = (title: string) => drawn.find(({ props }) => props.title === title)!.props;
const restoreDialog = () => drawn.find(({ props }) => props.onConfirm)!.props;

const encode = (event: object) => `${JSON.stringify(event)}\n`;
let asked: string[] = [];
let restoreStream: ReadableStreamDefaultController<Uint8Array>;
const send = (text: string) => restoreStream.enqueue(new TextEncoder().encode(text));

/** The API server. It answers a restore with a stream that the test writes. */
function server(path: string, method: string): Response {
  if (path === '/api/backups') return Response.json({ data: [BACKUP], total: 1 });
  if (path === `/api/backups/${BACKUP.id}/restore` && method === 'POST') {
    const body = new ReadableStream<Uint8Array>({ start: controller => { restoreStream = controller; } });
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } });
  }
  return Response.json({ error: 'Not found' }, { status: 404 });
}

/** The page has one address and the API another. The page's address answers every path with index.html and 200, as Tauri does. */
function addresses(page: string, api: string) {
  return async (input: string, init?: RequestInit) => {
    const url = new URL(input, page);
    const method = init?.method ?? 'GET';
    if (/restore|download/.test(url.pathname)) asked.push(`${method} ${url.href}`);
    if (url.origin !== api) return new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } });
    return server(url.pathname, method);
  };
}

let root: Root;
const step = (run: () => unknown) => act(async () => { await run(); });
async function open(windowProps: object, page: string, api: string) {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }, windowProps));
  vi.stubGlobal('fetch', vi.fn(addresses(page, api)));
  await step(() => root.render(createElement(Page)));
}

beforeEach(() => {
  asked = [];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  const noElement = { nodeType: 1, tagName: 'DIV', addEventListener() {}, removeEventListener() {}, ownerDocument: document };
  root = createRoot(noElement as unknown as HTMLElement);
});
afterEach(async () => {
  await step(() => root.unmount());
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('BUG-214 Restore in Database Backup', () => {
  const WHERE: [string, object, string, string][] = [
    ['the Desktop window', { __TAURI_INTERNALS__: {} }, 'tauri://localhost', 'http://localhost:3099'],
    ['the CLI', { ERD_INSTALL_MODE: 'cli' }, 'http://localhost:3101', 'http://localhost:3101'],
    ['Self-host', {}, 'https://erd.example.com', 'https://erd.example.com'],
  ];

  it.each(WHERE)('reaches the server and shows its progress in %s', async (_where, windowProps, page, api) => {
    await open(windowProps, page, api);
    await step(() => button('Restore database from this backup').onClick());

    const progress: unknown[] = [];
    let restored: Promise<unknown>;
    await step(() => {
      restored = restoreDialog().onConfirm((event: unknown) => progress.push(event));
      restored.catch(() => {});
    });
    expect(asked).toEqual([`POST ${api}/api/backups/${BACKUP.id}/restore`]);
    expect(told.error).not.toHaveBeenCalled();

    const first = encode({ type: 'progress', phase: 'pre-restore', percent: 10, message: 'Creating safety backup...' });
    await step(() => send(first.slice(0, 20)));
    expect(progress).toEqual([]);
    await step(() => send(first.slice(20)));
    expect(progress).toEqual([{ phase: 'pre-restore', percent: 10, message: 'Creating safety backup...' }]);

    await step(() => {
      send(encode({ type: 'done', auto_backup_id: 'safety-1', auto_backup_name: 'PreRestore_1', message: 'Restored' }));
      restoreStream.close();
    });
    await expect(restored!).resolves.toEqual({ auto_backup_id: 'safety-1', auto_backup_name: 'PreRestore_1', message: 'Restored' });
    expect(told.error).not.toHaveBeenCalled();
  });

  it('offers a reload that stays until it is used, because the page still shows the files from before (BUG-208)', async () => {
    const reload = vi.fn();
    await open({ location: { reload } }, 'https://erd.example.com', 'https://erd.example.com');
    await step(() => button('Restore database from this backup').onClick());
    await step(() => restoreDialog().onSuccess({ auto_backup_id: 'safety-1', auto_backup_name: 'PreRestore_1' }));
    expect(told.success).toHaveBeenCalledTimes(1);
    const [, { duration, action }] = told.success.mock.calls[0];
    expect(duration).toBe(Infinity);
    action.onClick();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('asks the API for a download when it has its own address', async () => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.com');
    await open({}, 'https://erd.example.com', 'https://api.example.com');
    await step(() => button('Download backup').onClick());
    expect(asked).toEqual([`GET https://api.example.com/api/backups/${BACKUP.id}/download`]);
  });
});
