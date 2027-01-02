import { describe, expect, it } from 'vitest';
import { accountOf, automaticName, canConnect, connectsDifferently, draftOf, newDraft, optionsSummary, withHost, withType, withUrlRead } from './connection-draft';
import type { Connection } from './connections';

const office: Connection = {
  id: 1, name: 'PostgreSQL, db.office', type: 'postgresql', host: 'db.office', port: 5433, user: 'ani', password: '***', environment: 'production', safeMode: 'read-only',
  sslMode: 'verify-ca', sslCa: '/ca.pem', sslCert: null, sslKey: null, queryTimeoutMs: 45_000, createdAt: '2027-01-01',
};

describe('the type of a new connection', () => {
  it('brings its own port and user', () => {
    expect(withType(newDraft(), 'mysql')).toMatchObject({ type: 'mysql', port: '3306', user: 'root' });
    expect(withType(withType(newDraft(), 'mysql'), 'postgresql')).toMatchObject({ port: '5432', user: 'postgres' });
  });

  it('leaves a port and a user that were typed', () => {
    expect(withType({ ...newDraft(), user: 'ani' }, 'mysql')).toMatchObject({ port: '3306', user: 'ani' });
    expect(withType({ ...newDraft(), port: '6543', user: '' }, 'mysql')).toMatchObject({ port: '6543', user: '' });
  });

  it('follows the type on the way through SQLite too', () => {
    expect(withType(withType(newDraft(), 'sqlite'), 'mysql')).toMatchObject({ port: '3306', user: 'root' });
    expect(withType(withType({ ...newDraft(), user: 'ani' }, 'sqlite'), 'mysql')).toMatchObject({ port: '3306', user: 'ani' });
  });
});

describe('a connection URL in the host', () => {
  const url = 'mysql://ani:s3cret@db:3307/shop?ssl=true';

  it('fills in the whole form at once when it is pasted', () => {
    expect(withHost(newDraft(), url)).toMatchObject({
      type: 'mysql', host: 'db', port: '3307', user: 'ani', password: 's3cret', sslMode: 'require', urlDatabase: 'shop', isFromUrl: true,
    });
  });

  it('is read when the field is left while it is typed', () => {
    const typed = [...url].reduce((draft, _letter, index) => withHost(draft, url.slice(0, index + 1)), { ...newDraft(), host: '' });
    expect(typed.host).toBe(url);
    expect(withUrlRead(typed)).toMatchObject({ host: 'db', password: 's3cret' });
  });

  it('is no longer where the form came from after the host is changed', () => {
    expect(withHost(withHost(newDraft(), url), 'db2')).toMatchObject({ host: 'db2', isFromUrl: false, urlDatabase: '', password: 's3cret' });
  });

  it('does not change the type of a saved connection', () => {
    const draft = withHost(draftOf(office, []), url);
    expect(draft).toMatchObject({ type: 'postgresql', host: url });
    expect(canConnect(draft)).toBe(false);
  });

  it('leaves the TLS of a saved connection alone unless it says something about it', () => {
    const draft = draftOf(office, []);
    expect(withHost(draft, 'postgres://ani:x@new-db/shop')).toMatchObject({ host: 'new-db', sslMode: 'verify-ca' });
    expect(withHost(draft, 'postgres://ani:x@new-db/shop?sslmode=disable').sslMode).toBe('disable');
  });

  it('never ends up in a name, also when nothing can read it', () => {
    const draft = { ...newDraft(), host: 'mongodb://ani:s3cret@db' };
    expect(automaticName(draft)).toBe('PostgreSQL, localhost');
    expect(canConnect(draft)).toBe(false);
  });
});

describe('what is saved', () => {
  it('has a name without one being typed', () => {
    expect(accountOf({ ...newDraft(), host: ' db.office ' })).toMatchObject({ name: 'PostgreSQL, db.office', host: 'db.office', port: 5432 });
    expect(accountOf({ ...newDraft(), type: 'sqlite', file: '/data/stock.sqlite' })).toMatchObject({ name: 'stock.sqlite', host: '/data/stock.sqlite', port: 0, user: '', password: null });
    expect(accountOf({ ...newDraft(), name: ' Office ' }).name).toBe('Office');
  });

  it('keeps the saved password unless one is typed or it is removed (BUG-222)', () => {
    const draft = draftOf(office, []);
    expect(draft.password).toBe('');
    expect(accountOf(draft).password).toBe('');
    expect(accountOf({ ...draft, removesPassword: true }).password).toBeNull();
    expect(accountOf({ ...draft, removesPassword: true, password: 'new' }).password).toBe('new');
  });

  it('needs a port that is one, or none for the port of the type', () => {
    const connects = (port: string) => canConnect({ ...newDraft(), port });
    expect(['5433', ' 5433 ', '1', '65535', ''].every(connects)).toBe(true);
    expect(['5433a', '54x2', '0', '65536', '-1', '5.5', '1e3'].some(connects)).toBe(false);
    expect(accountOf({ ...newDraft(), port: '' }).port).toBe(5432);
  });

  it('has a query timeout that the server takes', () => {
    const timeoutOf = (timeout: string) => accountOf({ ...newDraft(), timeout }).queryTimeoutMs;
    expect([timeoutOf('30'), timeoutOf('1.5'), timeoutOf(''), timeoutOf('abc'), timeoutOf('0.1'), timeoutOf('9999')]).toEqual([30_000, 1_500, 30_000, 30_000, 1_000, 600_000]);
  });
});

describe('an edited connection', () => {
  it('shows what is saved', () => {
    expect(draftOf(office, [])).toMatchObject({ host: 'db.office', port: '5433', user: 'ani', environment: 'production', sslCa: '/ca.pem', timeout: '45' });
    expect(optionsSummary(draftOf(office, []))).toBe('Production, read-only, TLS verify CA');
  });

  it('can be edited when it was saved without a host', () => {
    const draft = draftOf({ ...office, name: 'Old', host: '' }, []);
    expect(draft.host).toBe('localhost');
    expect(canConnect(draft)).toBe(true);
  });

  it('goes on following its host until it gets a name of its own', () => {
    expect(draftOf(office, []).name).toBe('');
    expect(draftOf({ ...office, name: 'Office' }, []).name).toBe('Office');
  });

  it('shows the file that its DB Clients open, also for an account from version 2.2 (BUG-224)', () => {
    const shop: Connection = { ...office, type: 'sqlite', name: 'Shop', host: 'localhost' };
    expect(draftOf(shop, [{ id: 7, accountId: 1, databaseName: '/data/shop.db' }]).file).toBe('/data/shop.db');
    expect(draftOf({ ...shop, host: '/data/new.db' }, []).file).toBe('/data/new.db');
  });

  it('is tried again only when it connects in another way', () => {
    const before = draftOf(office, []);
    expect(connectsDifferently(before, { ...before, name: 'Office', environment: 'staging', safeMode: 'normal', timeout: '5' })).toBe(false);
    expect(connectsDifferently(before, { ...before, host: 'db2' })).toBe(true);
    expect(connectsDifferently(before, { ...before, password: 'x' })).toBe(true);
    expect(connectsDifferently(before, { ...before, removesPassword: true })).toBe(true);
  });
});
