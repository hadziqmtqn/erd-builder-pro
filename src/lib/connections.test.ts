import { describe, expect, it } from 'vitest';
import { addedDatabases, addressOf, byLastUse, sqliteFiles, usesOf, type Catalog, type Connection } from './connections';

const connection = (id: number, change: Partial<Connection> = {}): Connection => ({
  id, name: `c${id}`, type: 'mysql', host: 'db', port: 3306, environment: 'development', safeMode: 'protected', sslMode: 'disable', queryTimeoutMs: 30_000, createdAt: `2027-01-0${id}T00:00:00Z`, ...change,
});
const use = (name: string, createdAt: string, isDeleted = false) => ({ uid: name, name, isDeleted, createdAt });
const catalogs: Catalog[] = [
  { id: 1, accountId: 1, databaseName: 'shop', dbClients: [use('Shop', '2027-01-09T00:00:00Z'), use('Old', '2027-01-02T00:00:00Z', true)] },
  { id: 2, accountId: 1, databaseName: 'stock', dbClients: [use('Stock', '2027-01-02T00:00:00Z', true)] },
  { id: 3, accountId: 2, databaseName: 'crm', dbClients: [] },
];

describe('the saved connections', () => {
  it('has the one that was used last first', () => {
    expect(byLastUse([connection(1), connection(2), connection(3)], catalogs).map(item => item.id)).toEqual([1, 3, 2]);
    expect(byLastUse([connection(1), connection(3)], []).map(item => item.id)).toEqual([3, 1]);
  });

  it('knows the DB Clients of a connection, the ones in the Trash too', () => {
    expect(usesOf({ id: 1 }, catalogs).map(item => item.name)).toEqual(['Shop', 'Old', 'Stock']);
    expect(usesOf({ id: 2 }, catalogs)).toEqual([]);
  });

  it('calls a database added only while a DB Client outside the Trash has it', () => {
    expect([...addedDatabases({ id: 1 }, catalogs)]).toEqual(['shop']);
  });
});

describe('the address of a connection', () => {
  it('is the host with its port, or the file', () => {
    expect(addressOf(connection(1, { host: null, port: null }), [])).toBe('localhost:3306');
    expect(addressOf(connection(4, { type: 'sqlite', host: '/data/a.db' }), [])).toBe('/data/a.db');
  });

  it('is the file of its database for an account from version 2.2 (BUG-224)', () => {
    const old = connection(4, { type: 'sqlite', host: 'localhost' });
    expect(sqliteFiles(old, [{ id: 9, accountId: 4, databaseName: '/data/a.db' }])).toEqual(['/data/a.db']);
  });
});
