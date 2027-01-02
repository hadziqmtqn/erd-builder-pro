import type { accountOf } from './connection-draft';
import { APP_PROBLEM, connectProblem, createDatabaseProblem, readTablesProblem, type ConnectionFailure, type ConnectionProblem } from './connection-problems';
import { baseName, type Catalog, type Connection } from './connections';
import { addCatalog, addConnection, createDatabase, createDbClient, deleteCatalog, deleteConnection, loadCatalogs, tryConnection, type Result } from './connections-api';
import { addSqliteDbClient } from './sqlite-db-client';

/** Where the new DB Client goes. */
export interface NewFile { name: string; projectId: string }

interface FromDatabase extends NewFile {
  connection: Connection;
  catalogs: Catalog[];
  database: string;
  /** The database does not exist yet. */
  isNew: boolean;
  /** It exists now, so another try must not create it again. */
  onDatabaseCreated: () => void;
}

export type Made = { uid: string } | { problem: ConnectionProblem; /** Saved without a DB Client. */ connection?: Connection };

/** A database that was added for a DB Client that did not come. Deleting it would also delete what another window made from it. */
async function removeUnused(catalogId: number) {
  const added = (await loadCatalogs())?.find(catalog => catalog.id === catalogId);
  if (added?._count?.dbClients === 0) await deleteCatalog(catalogId);
}

/** Reads the tables of a database on a saved connection and makes its DB Client. */
export async function makeDbClient({ connection, catalogs, database, isNew, onDatabaseCreated, name, projectId }: FromDatabase): Promise<Made> {
  if (isNew) {
    const created = await createDatabase(connection.id, database);
    // 409: it was made somewhere else since the list was read, and opening it is what was asked for.
    if (created.failure && created.failure.status !== 409) return { problem: createDatabaseProblem(created.failure, database) };
    onDatabaseCreated();
  }
  // Another window can have added it since the dialog opened.
  const known = (await loadCatalogs() ?? catalogs).find(catalog => catalog.accountId === connection.id && catalog.databaseName === database);
  const catalog = known ?? (await addCatalog(connection.id, database)).value;
  if (!catalog) return { problem: APP_PROBLEM };
  const made = await createDbClient(catalog.id, name, projectId);
  if (made.failure && !known) await removeUnused(catalog.id);
  if (made.failure) return { problem: readTablesProblem(made.failure, connection, connection.type === 'sqlite' ? baseName(database) : database) };
  const uid = made.value.dbClient?.uid;
  return uid ? { uid } : { problem: APP_PROBLEM };
}

/** Saves the connection of a SQLite file together with its DB Client, or neither (BUG-137). */
export async function makeSqliteDbClient(account: ReturnType<typeof accountOf>, file: NewFile): Promise<Made> {
  const target = { type: account.type, host: account.host };
  const refused = await tryConnection(account);
  if (refused) return { problem: connectProblem(refused, target) };
  const saved = await addConnection(account);
  if (saved.failure) return { problem: APP_PROBLEM };

  const connection = saved.value;
  let failure: ConnectionFailure = {};
  const keep = <T>(result: Result<T>): T | null => {
    if (result.failure) failure = result.failure;
    return result.value;
  };
  const made = await addSqliteDbClient({
    createCatalog: async () => keep(await addCatalog(connection.id, account.host)),
    importCatalog: async catalogId => keep(await createDbClient(catalogId, file.name, file.projectId)),
    deleteAccount: async () => !(await deleteConnection(connection.id)).failure,
  });
  if ('uid' in made) return made;
  const problem = readTablesProblem(failure, target, baseName(account.host));
  return made.accountRemoved ? { problem } : { problem: { ...problem, help: `The connection ${connection.name} is saved, without a DB Client.` }, connection };
}
