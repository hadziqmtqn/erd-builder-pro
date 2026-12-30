/** What the server sends along with a database: how many DB Clients were made from it, the Trash included. */
type CountedCatalog = { accountId: number; _count?: { dbClients: number } };

/** How many DB Clients go with an account, or null when this browser does not know all of its databases. */
export function countDbClients(account: { id: number; _count?: { catalogs: number } }, catalogs: CountedCatalog[]): number | null {
  const own = catalogs.filter(catalog => catalog.accountId === account.id);
  if (own.length !== account._count?.catalogs || own.some(catalog => !catalog._count)) return null;
  return own.reduce((sum, catalog) => sum + catalog._count!.dbClients, 0);
}

/** A DB Client cannot work without its database account, so the server deletes both (BUG-223). */
export function dbClientDeletionWarning(count: number | null): string {
  if (count === 0) return 'No DB Client uses it.';
  if (count === 1) return 'This permanently deletes 1 DB Client, with its layout and saved queries. It cannot be restored from the Trash.';
  const clients = count === null ? 'every DB Client that uses it' : `${count} DB Clients`;
  return `This permanently deletes ${clients}, with their layouts and saved queries. They cannot be restored from the Trash.`;
}
