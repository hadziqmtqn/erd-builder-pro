import { describe, expect, it } from 'vitest';
import { databaseOptions, fileNameOf } from './database-options';

const list = { type: 'mysql', databases: ['mysql', 'shop', 'shop_old', 'sys'], added: new Set(['shop']), query: '', canCreate: true } as const;
const names = (options: ReturnType<typeof databaseOptions>) => options.map(option => `${option.section}: ${option.label}`);

describe('the databases to choose from', () => {
  it('has the own ones before those of the server', () => {
    expect(names(databaseOptions({ ...list, databases: [...list.databases] }))).toEqual(['Databases: shop', 'Databases: shop_old', 'System databases: mysql', 'System databases: sys']);
    expect(databaseOptions({ ...list, databases: [...list.databases] }).filter(option => option.isAdded).map(option => option.name)).toEqual(['shop']);
  });

  it('offers a new database for a name that no database has', () => {
    const search = (query: string, more = {}) => names(databaseOptions({ ...list, databases: [...list.databases], query, ...more }));
    expect(search('SHO')).toEqual(['Databases: shop', 'Databases: shop_old', 'New: Create database "SHO"']);
    expect(search('shop')).toEqual(['Databases: shop', 'Databases: shop_old']);
    expect(search(' stock ')).toEqual(['New: Create database "stock"']);
    expect(search('my stock')).toEqual([]);
    expect(search('1shop')).toEqual([]);
    expect(search('x'.repeat(64))).toEqual([]);
    expect(search('stock', { canCreate: false })).toEqual([]);
  });

  it('keeps a picked new database after the search is emptied', () => {
    expect(names(databaseOptions({ ...list, databases: ['shop'], pickedNew: 'stock' }))).toEqual(['Databases: shop', 'New: Create database "stock"']);
  });

  it('shows a SQLite file by its name', () => {
    expect(databaseOptions({ type: 'sqlite', databases: ['/data/stock.sqlite'], added: new Set(), query: '', canCreate: false })).toMatchObject([{ name: '/data/stock.sqlite', label: 'stock.sqlite' }]);
  });
});

describe('the name of the DB Client', () => {
  it('is the one of the database, without the ending of a file', () => {
    expect(fileNameOf('mysql', 'shop.db')).toBe('shop.db');
    expect(fileNameOf('sqlite', '/data/stock.sqlite3')).toBe('stock');
    expect(fileNameOf('sqlite', 'C:\\data\\stock.v2.db')).toBe('stock.v2');
    expect(fileNameOf('sqlite', '/data/.db')).toBe('.db');
    expect(fileNameOf('sqlite', '')).toBe('');
  });
});
