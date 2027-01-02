import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ auth: {} as { user: object | null; isGuest: boolean } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => app.auth }));
vi.mock('@/hooks/useDataViewerHelpers', () => ({ forgetDatabases: vi.fn() }));
vi.mock('@/lib/notify', () => ({ named: (name: string, rest: string) => `${name} ${rest}`, notify: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), apiFetch: vi.fn() }));

import { apiFetch } from '@/lib/api';
import { notify } from '@/lib/notify';
import { run, step } from '@/lib/testing-react';
import { forgetDatabases } from './useDataViewerHelpers';
import { useNewDbClient } from './useNewDbClient';

const CLI = { ERD_INSTALL_MODE: 'cli' };
const REFUSED = { success: false, reason: 'credentials', message: 'Access denied' };
const OK = { success: true };

const mysql = { id: 1, name: 'Shop server', type: 'mysql', host: 'db', port: 3306, user: 'ani', password: '***', environment: 'development', safeMode: 'protected', sslMode: 'disable', queryTimeoutMs: 30_000, createdAt: '2027-01-01', _count: { catalogs: 1 } };
const office = { ...mysql, id: 2, name: 'Office', type: 'postgresql', port: 5432, createdAt: '2026-12-01', _count: { catalogs: 0 } };
const shop = { id: 7, accountId: 1, databaseName: 'shop', _count: { dbClients: 1 }, dbClients: [{ uid: 'u1', name: 'Shop', isDeleted: false, createdAt: '2027-01-02' }] };

type Answer = object | ((body: any) => object | Promise<object>) | undefined;
let answers: Record<string, Answer>;
let asked: [string, any?][];
/** An answer with a status other than 200. */
const refuse = (status: number, body: object = {}) => ({ status, body });

beforeEach(() => {
  vi.clearAllMocks();
  app.auth = { user: { id: 1 }, isGuest: false };
  asked = [];
  answers = {
    'GET /api/accounts': [mysql, office], 'GET /api/catalogs': [shop],
    'POST /api/accounts/1/databases': { databases: [{ name: 'mysql' }, { name: 'shop' }, { name: 'stock' }] },
    'POST /api/accounts/2/databases': { databases: [{ name: 'postgres' }] },
  };
  vi.mocked(apiFetch).mockImplementation(async (path, init) => {
    const key = `${init?.method} ${path}`, body = init?.body && JSON.parse(String(init.body));
    asked.push(body ? [key, body] : [key]);
    const given = answers[key];
    const answer: any = typeof given === 'function' ? await given(body) : given;
    if (!answer) throw new Error(`No answer for ${key}`);
    return answer.status ? Response.json(answer.body, { status: answer.status }) : Response.json(answer);
  });
});
afterEach(() => vi.unstubAllGlobals());

async function open(page: object = CLI, more: Partial<Parameters<typeof useNewDbClient>[0]> = {}) {
  const calls = { resolveProject: vi.fn(async (): Promise<string | null> => '4'), onCreated: vi.fn(), onDeleted: vi.fn(), ...more };
  const hook = await run(() => useNewDbClient(calls), page);
  return { ...hook, ...calls, get dialog() { return hook.result.current; } };
}
type Opened = Awaited<ReturnType<typeof open>>;
const type = ({ dialog }: Opened, change: object) => step(() => dialog.change({ ...dialog.draft, ...change }));
const submit = (opened: Opened) => step(() => opened.dialog.submit());
const names = (opened: Opened) => opened.dialog.options.map(option => option.name);
const requests = () => asked.map(([key]) => key);

describe('BUG-226 where connections are asked for', () => {
  it.each([['Desktop', { __TAURI_INTERNALS__: {} }], ['the CLI', CLI]])('they are in %s', async (_app, page) => {
    const opened = await open(page);
    expect(requests().slice(0, 2)).toEqual(['GET /api/accounts', 'GET /api/catalogs']);
    expect(opened.dialog.connections.map(connection => connection.name)).toEqual(['Shop server', 'Office']);
  });

  it.each([['Web and Cloud', {}], ['Docker', { ERD_INSTALL_MODE: 'docker' }]])('they are not in %s, where the server has no DB Client', async (_app, page) => {
    await open(page);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it.each([['a guest', { user: { id: 'guest' }, isGuest: true }], ['a visitor who is not signed in yet', { user: null, isGuest: false }]])('they are not for %s', async (_visitor, auth) => {
    app.auth = auth;
    await open();
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

describe('the databases of a connection', () => {
  it('are shown at once for the one that was used last', async () => {
    const opened = await open();
    expect(opened.dialog.selected?.name).toBe('Shop server');
    expect(names(opened)).toEqual(['shop', 'stock', 'mysql']);
    expect(opened.dialog.canSubmit).toBe(false);
  });

  it('say why there are none, and go on with another connection', async () => {
    answers['POST /api/accounts/1/databases'] = refuse(500, { error: 'x', reason: 'unreachable', detail: 'connect ECONNREFUSED' });
    const opened = await open();
    expect(opened.dialog).toMatchObject({ isUnreachable: true, options: [], problem: { title: 'Nothing answered at db:3306' } });
    await step(() => opened.dialog.showDatabases(opened.dialog.connections[1]));
    expect(opened.dialog).toMatchObject({ isUnreachable: false, problem: null });
    expect(names(opened)).toEqual(['postgres']);
  });

  it('never belong to the connection that was left', async () => {
    let answer = (_list: object) => {};
    answers['POST /api/accounts/1/databases'] = () => new Promise<object>(resolve => { answer = resolve; });
    const opened = await open();
    await step(() => opened.dialog.showDatabases(opened.dialog.connections[1]));
    await step(() => answer({ databases: [{ name: 'shop' }] }));
    expect(names(opened)).toEqual(['postgres']);
  });

  it('can be loaded again when the app did not answer', async () => {
    const saved = answers['GET /api/accounts'];
    answers['GET /api/accounts'] = undefined;
    const opened = await open();
    expect(opened.dialog).toMatchObject({ hasFailed: true, problem: { title: 'Your connections could not be loaded' } });
    answers['GET /api/accounts'] = saved;
    await step(() => opened.dialog.reload());
    expect(opened.dialog).toMatchObject({ hasFailed: false, problem: null });
    expect(names(opened)).toHaveLength(3);
  });
});

describe('a new DB Client', () => {
  it('takes the name of its database until another one is typed', async () => {
    const opened = await open();
    await step(() => opened.dialog.pick(opened.dialog.options[1]));
    expect(opened.dialog.fileName).toBe('stock');
    await step(() => opened.dialog.setFileName('Warehouse'));
    await step(() => opened.dialog.pick(opened.dialog.options[0]));
    expect(opened.dialog.fileName).toBe('Warehouse');
    await step(() => opened.dialog.setFileName(''));
    await step(() => opened.dialog.pick(opened.dialog.options[1]));
    expect(opened.dialog.fileName).toBe('stock');
  });

  it('is made from the database that was there already', async () => {
    answers['POST /api/catalogs/7/import'] = { dbClient: { uid: 'new' } };
    const opened = await open();
    await step(() => opened.dialog.pick(opened.dialog.options[0]));
    await submit(opened);
    expect(asked.at(-1)).toEqual(['POST /api/catalogs/7/import', { name: 'shop', project_id: '4' }]);
    expect(requests()).not.toContain('POST /api/catalogs');
    expect(opened.onCreated).toHaveBeenCalledWith({ uid: 'new', name: 'shop' }, true);
  });

  it('can have a new database, which is created only once', async () => {
    answers['POST /api/accounts/1/databases/create'] = { name: 'crm' };
    answers['POST /api/catalogs'] = { id: 8 };
    answers['POST /api/catalogs/8/import'] = refuse(500, { reason: 'other', detail: 'no access' });
    const opened = await open();
    await step(() => opened.dialog.search('crm'));
    await step(() => opened.dialog.pick(opened.dialog.options[0]));
    await submit(opened);
    expect(opened.dialog).toMatchObject({ busy: null, problem: { title: 'The tables of crm could not be read', detail: 'no access' }, picked: { name: 'crm', isNew: false } });

    answers['POST /api/catalogs/8/import'] = { dbClient: { uid: 'new' } };
    await submit(opened);
    expect(requests().filter(key => key.endsWith('/create'))).toHaveLength(1);
    expect(opened.onCreated).toHaveBeenCalledOnce();
  });

  it('is not made from a database that a search has hidden', async () => {
    const opened = await open();
    await step(() => opened.dialog.pick(opened.dialog.options[1]));
    await step(() => opened.dialog.search('crm'));
    expect(opened.dialog).toMatchObject({ picked: null, fileName: '', canSubmit: false });
    await step(() => opened.dialog.search('sto'));
    expect(opened.dialog).toMatchObject({ picked: { name: 'stock' }, canSubmit: true });
  });

  it.each([[0, true], [1, false]])('leaves no database behind when it fails, unless another window used it (%i DB Clients)', async (dbClients, isRemoved) => {
    answers['POST /api/catalogs'] = { id: 8 };
    answers['POST /api/catalogs/8/import'] = refuse(500, { reason: 'other', detail: 'no access' });
    answers['DELETE /api/catalogs/8'] = { success: true };
    const opened = await open();
    await step(() => opened.dialog.pick(opened.dialog.options[1]));
    answers['POST /api/catalogs'] = () => {
      answers['GET /api/catalogs'] = [shop, { id: 8, accountId: 1, databaseName: 'stock', _count: { dbClients } }];
      return { id: 8 };
    };
    await submit(opened);
    expect(opened.dialog.problem?.title).toBe('The tables of stock could not be read');
    expect(requests().includes('DELETE /api/catalogs/8')).toBe(isRemoved);
  });

  it('keeps a database that was there before when it fails', async () => {
    answers['POST /api/catalogs/7/import'] = refuse(500, { reason: 'other', detail: 'no access' });
    const opened = await open();
    await step(() => opened.dialog.pick(opened.dialog.options[0]));
    await submit(opened);
    expect(requests().some(key => key.startsWith('DELETE'))).toBe(false);
  });

  it('is not made without a Project', async () => {
    const opened = await open(CLI, { resolveProject: vi.fn(async () => null) });
    await step(() => opened.dialog.pick(opened.dialog.options[0]));
    await submit(opened);
    expect(opened.dialog.problem?.title).toBe('ERD Builder Pro could not finish this');
    expect(requests().some(key => key.endsWith('/import'))).toBe(false);
  });

  it('is finished after the dialog was closed', async () => {
    let answer = (_made: object) => {};
    answers['POST /api/catalogs/7/import'] = () => new Promise<object>(resolve => { answer = resolve; });
    const opened = await open();
    await step(() => opened.dialog.createFrom(opened.dialog.options[0]));
    expect(opened.dialog).toMatchObject({ busy: 'creating', canSubmit: false });
    await opened.unmount();
    await step(() => answer({ dbClient: { uid: 'new' } }));
    expect(opened.onCreated).toHaveBeenCalledWith({ uid: 'new', name: 'shop' }, false);
  });
});

describe('a new connection', () => {
  const first = async () => {
    answers['GET /api/accounts'] = [];
    answers['GET /api/catalogs'] = [];
    return open();
  };

  it('is saved only after it connected, and keeps what was typed until then', async () => {
    answers['POST /api/accounts/test-cred'] = REFUSED;
    answers['POST /api/accounts'] = { ...office, id: 3 };
    answers['POST /api/accounts/3/databases'] = { databases: [{ name: 'crm' }] };
    const opened = await first();
    expect(opened.dialog.view).toBe('new');
    await type(opened, { host: 'db', password: 'wrong' });
    await submit(opened);
    expect(opened.dialog).toMatchObject({ view: 'new', busy: null, draft: { host: 'db', password: 'wrong' }, problem: { field: 'password' }, focus: { field: 'password' } });
    expect(requests()).not.toContain('POST /api/accounts');

    answers['POST /api/accounts/test-cred'] = OK;
    await type(opened, { password: 'right' });
    expect(opened.dialog.problem).toBeNull();
    await submit(opened);
    expect(asked.find(([key]) => key === 'POST /api/accounts')![1]).toMatchObject({ name: 'PostgreSQL, db', password: 'right' });
    expect(opened.dialog).toMatchObject({ view: 'databases', selected: { id: 3 }, draft: { password: '' } });
    expect(names(opened)).toEqual(['crm']);
  });

  it('is not saved when it was left before the answer', async () => {
    let answer = (_result: object) => {};
    answers['POST /api/accounts/test-cred'] = () => new Promise<object>(resolve => { answer = resolve; });
    const opened = await open();
    await step(() => opened.dialog.showNew());
    await submit(opened);
    expect(opened.dialog.busy).toBe('connecting');
    await step(() => opened.dialog.showDatabases(opened.dialog.connections[0]));
    await step(() => answer(OK));
    expect(requests()).not.toContain('POST /api/accounts');
    expect(opened.dialog.view).toBe('databases');
  });

  it('opens the database of a pasted connection URL', async () => {
    answers['POST /api/accounts/test-cred'] = OK;
    answers['POST /api/accounts'] = { ...office, id: 3 };
    answers['POST /api/accounts/3/databases'] = { databases: [{ name: 'crm' }, { name: 'shop' }] };
    const opened = await first();
    await type(opened, { host: 'postgres://ani:s3cret@db/shop' });
    await submit(opened);
    expect(asked.find(([key]) => key.endsWith('test-cred'))![1]).toMatchObject({ host: 'db', user: 'ani', password: 's3cret' });
    expect(opened.dialog).toMatchObject({ picked: { name: 'shop' }, fileName: 'shop', canSubmit: true });
  });
});

describe('BUG-137 a new SQLite file', () => {
  const openFile = async () => {
    answers['POST /api/accounts/test-cred'] = OK;
    answers['POST /api/accounts'] = { ...mysql, id: 3, type: 'sqlite', name: 'stock.sqlite', host: '/data/stock.sqlite' };
    answers['POST /api/catalogs'] = { id: 9 };
    answers['DELETE /api/accounts/3'] = { success: true };
    const opened = await open();
    await step(() => opened.dialog.showNew());
    await type(opened, { type: 'sqlite', file: '/data/stock.sqlite' });
    return opened;
  };

  it('becomes a DB Client in one step', async () => {
    const opened = await openFile();
    answers['POST /api/catalogs/9/import'] = { dbClient: { uid: 'new' } };
    expect(opened.dialog.fileName).toBe('stock');
    await submit(opened);
    expect(opened.onCreated).toHaveBeenCalledWith({ uid: 'new', name: 'stock' }, true);
  });

  it('is not saved when it cannot be opened', async () => {
    const opened = await openFile();
    answers['POST /api/accounts/test-cred'] = { success: false, reason: 'missing-file', message: 'ENOENT' };
    await submit(opened);
    expect(opened.dialog).toMatchObject({ view: 'new', draft: { file: '/data/stock.sqlite' }, problem: { field: 'file', title: 'No file has this path' } });
    expect(requests()).not.toContain('POST /api/accounts');
  });

  it('leaves no connection behind when its tables cannot be read', async () => {
    const opened = await openFile();
    answers['POST /api/catalogs/9/import'] = refuse(500, { reason: 'other', detail: 'malformed' });
    await submit(opened);
    expect(requests().at(-1)).toBe('DELETE /api/accounts/3');
    expect(opened.dialog.connections).toHaveLength(2);
    expect(opened.dialog.problem?.title).toBe('The tables of stock.sqlite could not be read');
  });

  it('says so when the connection is still there', async () => {
    const opened = await openFile();
    answers['POST /api/catalogs/9/import'] = refuse(500, { reason: 'other', detail: 'malformed' });
    answers['DELETE /api/accounts/3'] = refuse(500);
    await submit(opened);
    expect(opened.dialog.problem?.help).toBe('The connection stock.sqlite is saved, without a DB Client.');
    expect(opened.dialog.connections).toHaveLength(3);
  });

  it('uses the connection that is still there for another try', async () => {
    const opened = await openFile();
    answers['POST /api/catalogs/9/import'] = refuse(500, { reason: 'other', detail: 'malformed' });
    answers['DELETE /api/accounts/3'] = refuse(500);
    await submit(opened);
    expect(opened.dialog).toMatchObject({ view: 'databases', selected: { id: 3 }, canSubmit: true });
    await submit(opened);
    expect(requests().filter(key => key === 'POST /api/accounts')).toHaveLength(1);
  });
});

describe('editing a connection', () => {
  it('tries new settings with the saved password before it saves them', async () => {
    answers['POST /api/accounts/test-cred'] = REFUSED;
    const opened = await open();
    await step(() => opened.dialog.edit(opened.dialog.connections[0]));
    await type(opened, { host: 'db2' });
    await submit(opened);
    expect(asked.at(-1)).toEqual(['POST /api/accounts/test-cred', expect.objectContaining({ accountId: 1, host: 'db2', password: '' })]);
    expect(opened.dialog).toMatchObject({ view: 'edit', draft: { host: 'db2' }, problem: { field: 'password' } });
  });

  it('saves a new name also while the server is away', async () => {
    answers['PUT /api/accounts/1'] = { ...mysql, name: 'Main', movedCatalogIds: [] };
    const opened = await open();
    await step(() => opened.dialog.edit(opened.dialog.connections[0]));
    await type(opened, { name: 'Main' });
    await submit(opened);
    expect(requests()).not.toContain('POST /api/accounts/test-cred');
    expect(opened.dialog).toMatchObject({ view: 'databases', selected: { id: 1 } });
  });

  it('forgets what was read from a file that moved (BUG-224)', async () => {
    answers['PUT /api/accounts/1'] = { ...mysql, movedCatalogIds: [7] };
    const opened = await open();
    await step(() => opened.dialog.edit(opened.dialog.connections[0]));
    await type(opened, { name: 'Main' });
    await submit(opened);
    expect(forgetDatabases).toHaveBeenCalledWith([7]);
  });

  it('goes back to the databases with Cancel', async () => {
    const opened = await open();
    await step(() => opened.dialog.edit(opened.dialog.connections[0]));
    await step(() => { expect(opened.dialog.goBack()).toBe(true); });
    expect(opened.dialog.view).toBe('databases');
    expect(opened.dialog.goBack()).toBe(false);
  });
});

describe('deleting a connection', () => {
  it('goes on with the next one and tells which files are gone', async () => {
    answers['DELETE /api/accounts/1'] = { success: true };
    const opened = await open();
    await step(() => opened.dialog.askToDelete(opened.dialog.connections[0]));
    expect(requests().filter(key => key === 'GET /api/catalogs')).toHaveLength(2);
    expect(opened.dialog.focus).toEqual({ field: 'cancel' });
    await submit(opened);
    expect(notify.success).toHaveBeenCalledWith('Shop server deleted');
    expect(opened.onDeleted).toHaveBeenCalledWith(shop.dbClients);
    expect(opened.dialog).toMatchObject({ view: 'databases', selected: { id: 2 } });
  });

  it('shows the form after the last one', async () => {
    answers['GET /api/accounts'] = [mysql];
    answers['DELETE /api/accounts/1'] = { success: true };
    const opened = await open();
    await step(() => opened.dialog.askToDelete(opened.dialog.connections[0]));
    await submit(opened);
    expect(opened.dialog).toMatchObject({ view: 'new', connections: [], selected: null });
  });

  it('keeps everything when the server refuses', async () => {
    answers['DELETE /api/accounts/1'] = refuse(500);
    const opened = await open();
    await step(() => opened.dialog.askToDelete(opened.dialog.connections[0]));
    await submit(opened);
    expect(opened.dialog).toMatchObject({ view: 'delete', busy: null, problem: { title: 'Shop server was not deleted' } });
    expect(opened.onDeleted).not.toHaveBeenCalled();
  });
});
