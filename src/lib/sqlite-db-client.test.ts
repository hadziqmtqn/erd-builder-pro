import { describe, expect, it } from 'vitest';
import { missingForAccount } from './sqlite-db-client';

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
