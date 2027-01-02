import { baseName, type DbType } from './connections';

export interface DatabaseOption {
  name: string;
  label: string;
  section: 'Databases' | 'System databases' | 'New';
  /** It does not exist yet. */
  isNew: boolean;
  /** A DB Client was made from it. That does not keep anyone from making another one. */
  isAdded: boolean;
}

const SYSTEM: Record<DbType, string[]> = { postgresql: ['postgres'], mysql: ['information_schema', 'mysql', 'performance_schema', 'sys'], sqlite: [] };
/** What the server accepts as the name of a new database. */
const NEW_NAME = /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/;

interface DatabaseList {
  type: DbType;
  databases: string[];
  added: Set<string>;
  query: string;
  canCreate: boolean;
  /** A new database that was picked stays in the list after the search field is emptied. */
  pickedNew?: string;
}

/** The rows of the list, in the order of the arrow keys. */
export function databaseOptions({ type, databases, added, query, canCreate, pickedNew }: DatabaseList): DatabaseOption[] {
  const wanted = query.trim();
  const existing = databases.filter(name => name.toLowerCase().includes(wanted.toLowerCase())).map((name): DatabaseOption => ({
    name, label: type === 'sqlite' ? baseName(name) : name, section: SYSTEM[type].includes(name) ? 'System databases' : 'Databases', isNew: false, isAdded: added.has(name),
  }));
  const created = wanted || pickedNew;
  const isOffered = canCreate && created && NEW_NAME.test(created) && !databases.includes(created);
  return [
    ...existing.filter(option => option.section === 'Databases'),
    ...existing.filter(option => option.section === 'System databases'),
    ...(isOffered ? [{ name: created, label: `Create database "${created}"`, section: 'New', isNew: true, isAdded: false } as const] : []),
  ];
}

/** The name that a DB Client gets from its database. */
export const fileNameOf = (type: DbType, database: string): string =>
  type === 'sqlite' ? baseName(database.trim()).replace(/(.)\.(?:db|sqlite3?)$/i, '$1') : database;
