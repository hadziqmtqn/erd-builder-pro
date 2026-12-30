import { describe, expect, it } from 'vitest';
import { countDbClients, dbClientDeletionWarning } from './db-client-deletion';

describe('BUG-223 what deleting a database account says', () => {
  const catalogs = [
    { accountId: 1, _count: { dbClients: 2 } },
    { accountId: 1, _count: { dbClients: 1 } },
    { accountId: 2, _count: { dbClients: 9 } },
  ];

  it('counts the DB Clients of this account only', () => {
    expect(countDbClients({ id: 1, _count: { catalogs: 2 } }, catalogs)).toBe(3);
    expect(countDbClients({ id: 3, _count: { catalogs: 0 } }, catalogs)).toBe(0);
  });

  it('gives no number while a database of the account is missing or was only just added', () => {
    expect(countDbClients({ id: 1, _count: { catalogs: 3 } }, catalogs)).toBeNull();
    expect(countDbClients({ id: 1 }, [])).toBeNull();
    expect(countDbClients({ id: 1, _count: { catalogs: 1 } }, [{ accountId: 1 }])).toBeNull();
  });

  it('says that the DB Clients are deleted for good', () => {
    expect(dbClientDeletionWarning(3)).toBe('This permanently deletes 3 DB Clients, with their layouts and saved queries. They cannot be restored from the Trash.');
    expect(dbClientDeletionWarning(1)).toBe('This permanently deletes 1 DB Client, with its layout and saved queries. It cannot be restored from the Trash.');
    expect(dbClientDeletionWarning(null)).toBe('This permanently deletes every DB Client that uses it, with their layouts and saved queries. They cannot be restored from the Trash.');
    expect(dbClientDeletionWarning(0)).toBe('No DB Client uses it.');
  });
});
