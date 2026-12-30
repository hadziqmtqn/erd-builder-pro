import { describe, expect, it, vi } from 'vitest';
import { addSqliteDbClient, missingForAccount, preselectedProject } from './sqlite-db-client';

const sqlite = { type: 'sqlite', name: 'Shop', host: '/data/shop.db', erdName: 'Shop', projectId: '4' } as const;

describe('BUG-137 what the account form still needs', () => {
  it('asks for a Project before a SQLite DB Client is created', () => {
    expect(missingForAccount({ ...sqlite, projectId: 'none' }, false)).toBe(true);
    expect(missingForAccount(sqlite, false)).toBe(false);
  });

  it('asks for the file, the file name and the server name too', () => {
    expect(missingForAccount({ ...sqlite, host: ' ' }, false)).toBe(true);
    expect(missingForAccount({ ...sqlite, erdName: ' ' }, false)).toBe(true);
    expect(missingForAccount({ ...sqlite, name: ' ' }, false)).toBe(true);
  });

  it('asks for no Project when nothing is created from the form', () => {
    expect(missingForAccount({ ...sqlite, erdName: '', projectId: 'none' }, true)).toBe(false);
    expect(missingForAccount({ type: 'postgresql', name: 'Office', host: '', projectId: 'none' }, false)).toBe(false);
  });
});

describe('BUG-137 the Project that is chosen when the form opens', () => {
  it('is the open Project, but only when the form offers it', () => {
    expect(preselectedProject('4', [{ id: 3 }, { id: 4 }])).toBe('4');
    expect(preselectedProject('4', [{ id: 3 }])).toBe('none');
    expect(preselectedProject('4', [])).toBe('none');
    expect(preselectedProject(null, [{ id: 3 }])).toBe('none');
  });
});

describe('BUG-137 the DB Client of a new SQLite account', () => {
  const steps = () => ({
    createCatalog: vi.fn(async (): Promise<{ id: number } | null> => ({ id: 7 })),
    importCatalog: vi.fn(async (): Promise<{ dbClient?: { uid?: string } } | null> => ({ dbClient: { uid: 'abc' } })),
    deleteAccount: vi.fn(async () => true),
  });

  it('keeps the account when the DB Client is made', async () => {
    const all = steps();
    expect(await addSqliteDbClient(all)).toEqual({ uid: 'abc' });
    expect(all.importCatalog).toHaveBeenCalledWith(7);
    expect(all.deleteAccount).not.toHaveBeenCalled();
  });

  it('removes the account when the file cannot be read', async () => {
    const all = steps();
    all.importCatalog.mockResolvedValue(null);
    expect(await addSqliteDbClient(all)).toEqual({ accountRemoved: true });
  });

  it('removes the account when its database cannot be added', async () => {
    const all = steps();
    all.createCatalog.mockResolvedValue(null);
    expect(await addSqliteDbClient(all)).toEqual({ accountRemoved: true });
    expect(all.importCatalog).not.toHaveBeenCalled();
  });

  it('says so when the account is still there', async () => {
    const all = steps();
    all.importCatalog.mockResolvedValue(null);
    all.deleteAccount.mockResolvedValue(false);
    expect(await addSqliteDbClient(all)).toEqual({ accountRemoved: false });
  });
});
