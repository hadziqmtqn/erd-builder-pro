import { isHost, readConnectionUrl } from './connection-url';
import {
  baseName, DB_TYPES, ENVIRONMENTS, SAFE_MODES, sqliteFiles, SSL_MODES,
  type Catalog, type Connection, type DbEnvironment, type DbSafeMode, type DbSslMode, type DbType,
} from './connections';

/** What is typed in the form of a connection. */
export interface ConnectionDraft {
  type: DbType;
  /** A saved connection keeps its type, because its DB Clients were made for it. */
  hasFixedType: boolean;
  host: string;
  port: string;
  user: string;
  password: string;
  /** Takes the saved password away. A typed one wins. */
  removesPassword: boolean;
  /** The file of a SQLite connection. */
  file: string;
  environment: DbEnvironment;
  safeMode: DbSafeMode;
  sslMode: DbSslMode;
  sslCa: string;
  sslCert: string;
  sslKey: string;
  /** In seconds. */
  timeout: string;
  /** Empty: `automaticName`. */
  name: string;
  isFromUrl: boolean;
  /** The database that a pasted connection URL names. */
  urlDatabase: string;
}

export const newDraft = (): ConnectionDraft => ({
  type: 'postgresql', hasFixedType: false, host: 'localhost', port: DB_TYPES.postgresql.port, user: DB_TYPES.postgresql.user, password: '', removesPassword: false, file: '',
  environment: 'development', safeMode: 'protected', sslMode: 'disable', sslCa: '', sslCert: '', sslKey: '', timeout: '30', name: '', isFromUrl: false, urlDatabase: '',
});

export function draftOf(connection: Connection, catalogs: Catalog[]): ConnectionDraft {
  const draft: ConnectionDraft = {
    ...newDraft(),
    type: connection.type,
    hasFixedType: true,
    host: connection.host?.trim() || 'localhost',
    port: connection.port ? String(connection.port) : DB_TYPES[connection.type].port,
    user: connection.user ?? '',
    file: connection.type === 'sqlite' ? sqliteFiles(connection, catalogs)[0] ?? '' : '',
    environment: connection.environment,
    safeMode: connection.safeMode,
    sslMode: connection.sslMode,
    sslCa: connection.sslCa ?? '',
    sslCert: connection.sslCert ?? '',
    sslKey: connection.sslKey ?? '',
    timeout: String(connection.queryTimeoutMs / 1000),
  };
  // A name that was never typed goes on following the host.
  return { ...draft, name: connection.name === automaticName(draft) ? '' : connection.name };
}

/** The port and the user follow the type until they were changed by hand. */
export function withType(draft: ConnectionDraft, type: DbType): ConnectionDraft {
  const before = DB_TYPES[draft.type], after = DB_TYPES[type];
  if (type === 'sqlite') return { ...draft, type };
  // SQLite has neither, so the fields still hold those of the type before it.
  const isDefault = (value: string, field: 'port' | 'user') => value === before[field] || (draft.type === 'sqlite' && (value === DB_TYPES.postgresql[field] || value === DB_TYPES.mysql[field]));
  return { ...draft, type, port: isDefault(draft.port, 'port') ? after.port : draft.port, user: isDefault(draft.user, 'user') ? after.user : draft.user };
}

/** Takes a connection URL in the host apart. Any other host stays as it is. */
export function withUrlRead(draft: ConnectionDraft): ConnectionDraft {
  const url = readConnectionUrl(draft.host);
  if (!url || (draft.hasFixedType && url.type !== draft.type)) return draft;
  const { port, user } = DB_TYPES[url.type];
  return {
    ...draft, type: url.type, host: url.host || 'localhost', port: url.port || port, user: url.user || user, password: url.password,
    // A URL that says nothing about TLS must not turn it off.
    sslMode: url.sslMode ?? draft.sslMode, isFromUrl: true, urlDatabase: url.database,
  };
}

/** A URL that was pasted comes as a whole; one that is typed is read when the field is left, or it would change while typing. */
export function withHost(draft: ConnectionDraft, host: string): ConnectionDraft {
  const next = { ...draft, host, isFromUrl: false, urlDatabase: '' };
  return Math.abs(host.length - draft.host.length) === 1 ? next : withUrlRead(next);
}

export const automaticName = ({ type, host, file }: Pick<ConnectionDraft, 'type' | 'host' | 'file'>): string =>
  type === 'sqlite' ? baseName(file.trim()) || 'SQLite file' : `${DB_TYPES[type].name}, ${(isHost(host) && host.trim()) || 'localhost'}`;

export const optionsSummary = ({ environment, safeMode, sslMode }: ConnectionDraft): string =>
  `${ENVIRONMENTS[environment]}, ${SAFE_MODES[safeMode].toLowerCase()}, TLS ${SSL_MODES[sslMode].toLowerCase().replace(' ca', ' CA')}`;

/** Whether the port can be used. An empty one stands for the port of the type. */
export const isPort = (port: string) => port.trim() === '' || (/^\d+$/.test(port.trim()) && Number(port) >= 1 && Number(port) <= 65_535);

/** Whether enough is filled in to try it. */
export function canConnect(draft: ConnectionDraft): boolean {
  if (draft.type === 'sqlite') return draft.file.trim() !== '';
  const { host, port } = withUrlRead(draft);
  return host.trim() !== '' && isHost(host) && isPort(port);
}

/** The server takes 1 to 600 seconds. */
const timeoutMs = (seconds: string) => Math.min(Math.max(Math.round(Number(seconds) * 1000) || 30_000, 1_000), 600_000);

/** What the API gets. An empty password keeps the saved one of an edited connection, and null removes it (BUG-222). */
export function accountOf(draft: ConnectionDraft) {
  const isSqlite = draft.type === 'sqlite';
  return {
    name: draft.name.trim() || automaticName(draft),
    type: draft.type,
    host: isSqlite ? draft.file.trim() : draft.host.trim(),
    port: isSqlite ? 0 : Number(draft.port) || Number(DB_TYPES[draft.type].port),
    user: isSqlite ? '' : draft.user.trim(),
    password: isSqlite || (draft.removesPassword && !draft.password) ? null : draft.password,
    environment: draft.environment,
    safeMode: draft.safeMode,
    sslMode: draft.sslMode,
    sslCa: draft.sslCa.trim(),
    sslCert: draft.sslCert.trim(),
    sslKey: draft.sslKey.trim(),
    queryTimeoutMs: timeoutMs(draft.timeout),
  };
}

const HOW_IT_CONNECTS = ['type', 'host', 'port', 'user', 'password', 'removesPassword', 'file', 'sslMode', 'sslCa', 'sslCert', 'sslKey'] as const;

/** Whether an edited connection has to be tried again. A new name does not need the server to be there. */
export const connectsDifferently = (before: ConnectionDraft, after: ConnectionDraft): boolean =>
  HOW_IT_CONNECTS.some(field => before[field] !== after[field]);
