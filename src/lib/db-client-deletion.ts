/** What the server sends along with a database: how many DB Clients were made from it, the Trash included. */
type CountedCatalog = { accountId: number; _count?: { dbClients: number } };

/** How many DB Clients go with a connection, or null when this browser does not know all of its databases. */
export function countDbClients(account: { id: number; _count?: { catalogs: number } }, catalogs: CountedCatalog[]): number | null {
  const own = catalogs.filter(catalog => catalog.accountId === account.id);
  if (own.length !== account._count?.catalogs || own.some(catalog => !catalog._count)) return null;
  return own.reduce((sum, catalog) => sum + catalog._count!.dbClients, 0);
}

/** A DB Client cannot work without its connection, so the server deletes both (BUG-223). */
export function dbClientDeletionWarning(count: number | null): string {
  if (count === 0) return 'No DB Client uses this connection.';
  if (count === 1) return 'This DB Client is deleted too, because it needs this connection. Its layout and saved queries are deleted with it. It cannot be restored from the Trash.';
  const clients = count === null ? 'Every DB Client that uses this connection is deleted too.' : `These ${count} DB Clients are deleted too, because they need this connection.`;
  return `${clients} Their layouts and saved queries are deleted with them. They cannot be restored from the Trash.`;
}
