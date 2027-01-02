import { describe, expect, it } from 'vitest';
import { countDbClients, dbClientDeletionWarning } from './db-client-deletion';

describe('BUG-223 what deleting a connection says', () => {
  const catalogs = [
    { accountId: 1, _count: { dbClients: 2 } },
    { accountId: 1, _count: { dbClients: 1 } },
    { accountId: 2, _count: { dbClients: 9 } },
  ];

  it('counts the DB Clients of this connection only', () => {
    expect(countDbClients({ id: 1, _count: { catalogs: 2 } }, catalogs)).toBe(3);
    expect(countDbClients({ id: 3, _count: { catalogs: 0 } }, catalogs)).toBe(0);
  });

  it('gives no number while a database of the connection is missing or was only just added', () => {
    expect(countDbClients({ id: 1, _count: { catalogs: 3 } }, catalogs)).toBeNull();
    expect(countDbClients({ id: 1 }, [])).toBeNull();
    expect(countDbClients({ id: 1, _count: { catalogs: 1 } }, [{ accountId: 1 }])).toBeNull();
  });

  it('says that the DB Clients are deleted for good', () => {
    expect(dbClientDeletionWarning(3)).toBe('These 3 DB Clients are deleted too, because they need this connection. Their layouts and saved queries are deleted with them. They cannot be restored from the Trash.');
    expect(dbClientDeletionWarning(1)).toBe('This DB Client is deleted too, because it needs this connection. Its layout and saved queries are deleted with it. It cannot be restored from the Trash.');
    expect(dbClientDeletionWarning(null)).toBe('Every DB Client that uses this connection is deleted too. Their layouts and saved queries are deleted with them. They cannot be restored from the Trash.');
    expect(dbClientDeletionWarning(0)).toBe('No DB Client uses this connection.');
  });
});
