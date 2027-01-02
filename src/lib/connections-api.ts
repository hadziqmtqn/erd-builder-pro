import { apiFetch } from './api';
import type { accountOf } from './connection-draft';
import type { ConnectionFailure } from './connection-problems';
import { sqliteFiles, type Catalog, type Connection } from './connections';

/** Either a value or a failure. The failure is an empty object when the app itself did not answer. */
export interface Result<T> { value: T | null; failure: (ConnectionFailure & { status?: number }) | null }
type Account = ReturnType<typeof accountOf>;

async function request<T>(method: string, path: string, body?: object): Promise<Result<T>> {
  try {
    const response = await apiFetch(path, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    const answer = await response.json();
    return response.ok ? { value: answer, failure: null } : { value: null, failure: { status: response.status, reason: answer?.reason, detail: answer?.detail } };
  } catch {
    return { value: null, failure: {} };
  }
}

/** Every connection of this user, and the databases that DB Clients were made from. */
export async function loadConnections(): Promise<{ connections: Connection[]; catalogs: Catalog[] } | null> {
  const [connections, catalogs] = await Promise.all([request<Connection[]>('GET', '/api/accounts'), loadCatalogs()]);
  return connections.value && catalogs ? { connections: connections.value, catalogs } : null;
}

export const loadCatalogs = async (): Promise<Catalog[] | null> => (await request<Catalog[]>('GET', '/api/catalogs')).value;

async function tried(path: string, body?: object): Promise<ConnectionFailure | null> {
  const answer = await request<{ success: boolean; reason?: string; message?: string }>('POST', path, body);
  if (answer.failure) return answer.failure;
  return answer.value.success ? null : { reason: answer.value.reason, detail: answer.value.message };
}

/** Why what is typed does not connect, or null. With the id of a saved connection an empty password stands for the saved one. */
export const tryConnection = (account: Account, accountId?: number) => tried('/api/accounts/test-cred', { ...account, accountId });
export const trySavedConnection = (id: number) => tried(`/api/accounts/${id}/test`);

export const addConnection = (account: Account) => request<Connection>('POST', '/api/accounts', account);
/** `movedCatalogIds`: the databases that point to another file now. */
export const changeConnection = (id: number, account: Account) => request<Connection & { movedCatalogIds: number[] }>('PUT', `/api/accounts/${id}`, account);
export const deleteConnection = (id: number) => request<object>('DELETE', `/api/accounts/${id}`);

export const listDatabases = (id: number) => request<{ databases: { name: string }[] }>('POST', `/api/accounts/${id}/databases`);
export const createDatabase = (id: number, name: string) => request<object>('POST', `/api/accounts/${id}/databases/create`, { name });

export const addCatalog = (accountId: number, databaseName: string) => request<Catalog>('POST', '/api/catalogs', { accountId, databaseName });
export const deleteCatalog = (id: number) => request<object>('DELETE', `/api/catalogs/${id}`);
/** Reads the tables of the database and makes the DB Client in a Project. */
export const createDbClient = (catalogId: number, name: string, projectId: string) =>
  request<{ dbClient?: { uid?: string } }>('POST', `/api/catalogs/${catalogId}/import`, { name, project_id: projectId });

/** What can be opened with a connection, asked of the server or the file itself. A SQLite connection has its file only. */
export async function databasesOf(connection: Connection, catalogs: Catalog[]): Promise<Result<string[]>> {
  if (connection.type === 'sqlite') {
    const failure = await trySavedConnection(connection.id);
    return failure ? { value: null, failure } : { value: sqliteFiles(connection, catalogs), failure: null };
  }
  const { value, failure } = await listDatabases(connection.id);
  return failure ? { value: null, failure } : { value: value.databases.map(database => database.name), failure: null };
}
