export type DbType = 'postgresql' | 'mysql' | 'sqlite';
export type DbEnvironment = 'local' | 'development' | 'staging' | 'production';
export type DbSafeMode = 'normal' | 'protected' | 'read-only';
export type DbSslMode = 'disable' | 'require' | 'verify-ca' | 'verify-full';

/** The address and account of a database server, or a SQLite file. The API and the database still call it an account. */
export interface Connection {
  id: number;
  name: string;
  type: DbType;
  host?: string | null;
  port?: number | null;
  user?: string | null;
  /** Never the password itself: `***` when one is saved. */
  password?: string | null;
  environment: DbEnvironment;
  safeMode: DbSafeMode;
  sslMode: DbSslMode;
  sslCa?: string | null;
  sslCert?: string | null;
  sslKey?: string | null;
  queryTimeoutMs: number;
  createdAt: string;
  _count?: { catalogs: number };
}

/** A DB Client that was made from a database, also when it is in the Trash. */
export interface DatabaseUse { uid: string; name: string; isDeleted: boolean; createdAt: string; project?: { uid?: string; name: string } | null }

/** A database of a connection that a DB Client was made from. */
export interface Catalog { id: number; accountId: number; databaseName: string; dbClients?: DatabaseUse[]; _count?: { dbClients: number } }

export const DB_TYPES: Record<DbType, { name: string; port: string; user: string }> = {
  postgresql: { name: 'PostgreSQL', port: '5432', user: 'postgres' },
  mysql: { name: 'MySQL', port: '3306', user: 'root' },
  sqlite: { name: 'SQLite', port: '', user: '' },
};

export const ENVIRONMENTS: Record<DbEnvironment, string> = { local: 'Local', development: 'Development', staging: 'Staging', production: 'Production' };
export const SAFE_MODES: Record<DbSafeMode, string> = { normal: 'Normal', protected: 'Protected', 'read-only': 'Read-only' };
export const SSL_MODES: Record<DbSslMode, string> = { disable: 'Off', require: 'Require', 'verify-ca': 'Verify CA', 'verify-full': 'Verify full' };

/** The last part of a path, on any system. */
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

const catalogsOf = (connection: { id: number }, catalogs: Catalog[]) => catalogs.filter(catalog => catalog.accountId === connection.id);

/**
 * The files of a SQLite connection. Its databases have them; its host is "localhost" when it comes from version 2.2
 * (BUG-224), so the host counts only while there is no database yet.
 */
export function sqliteFiles(connection: Connection, catalogs: Catalog[]): string[] {
  const files = catalogsOf(connection, catalogs).map(catalog => catalog.databaseName);
  return files.length ? [...new Set(files)] : connection.host?.trim() ? [connection.host.trim()] : [];
}

/** `localhost:3306`, or the file. */
export function addressOf(connection: Connection, catalogs: Catalog[]): string {
  if (connection.type === 'sqlite') return sqliteFiles(connection, catalogs)[0] ?? '';
  return serverAddress(connection.type, connection.host, connection.port);
}

export function serverAddress(type: DbType, host?: string | null, port?: number | string | null): string {
  const name = host?.trim() || 'localhost';
  // A PostgreSQL server on this computer can have a folder in the place of a host.
  if (name.startsWith('/')) return name;
  return `${name.includes(':') ? `[${name}]` : name}:${port || DB_TYPES[type].port}`;
}

/** Every DB Client that was made from a connection. */
export const usesOf = (connection: { id: number }, catalogs: Catalog[]): DatabaseUse[] =>
  catalogsOf(connection, catalogs).flatMap(catalog => catalog.dbClients ?? []);

/** The databases that a DB Client in a Project, not in the Trash, was made from. */
export const addedDatabases = (connection: { id: number }, catalogs: Catalog[]) =>
  new Set(catalogsOf(connection, catalogs).filter(catalog => catalog.dbClients?.some(use => !use.isDeleted)).map(catalog => catalog.databaseName));

/** The connection that a DB Client was last made from comes first. A new one counts as used when it was saved. */
export function byLastUse(connections: Connection[], catalogs: Catalog[]): Connection[] {
  const time = (value: string) => new Date(value).getTime() || 0;
  const lastUse = new Map(connections.map(connection =>
    [connection.id, Math.max(time(connection.createdAt), ...usesOf(connection, catalogs).map(use => time(use.createdAt)))]));
  return [...connections].sort((a, b) => lastUse.get(b.id)! - lastUse.get(a.id)!);
}
