import type { DbSslMode, DbType } from './connections';

export interface ConnectionUrl { type: DbType; host: string; port: string; user: string; password: string; database: string; /** Null when the URL does not say. */ sslMode: DbSslMode | null }

/** `DATABASE_URL="…"` is the whole line of a .env file, `jdbc:` and `mysql+driver:` are how Java and Python write it. */
const START = /^\s*(?:(?:export\s+)?\w+\s*=\s*)?["']?(?:jdbc:)?(postgres(?:ql)?|mysql2?|mariadb)(?:\+\w+)?:\/\//i;
const PLACE = /^(\[[^\]]*\]|[^:/?#,]*)(?::(\d+))?[^/?#]*(?:\/([^?#]*))?/;

const SSL: Record<string, DbSslMode> = {
  disable: 'disable', disabled: 'disable', false: 'disable', '0': 'disable',
  require: 'require', required: 'require', true: 'require', '1': 'require',
  'verify-ca': 'verify-ca', verify_ca: 'verify-ca', 'verify-full': 'verify-full', verify_identity: 'verify-full',
};

/** Whether a text can be a host. A URL or `user:password@host` is not: the password would end up in a name or a message. */
export const isHost = (text: string) => !/:\/\/|@/.test(text);

function decoded(text: string): string {
  try { return decodeURIComponent(text); } catch { return text; }
}

/** What a PostgreSQL or MySQL connection URL says, or null for any other text. An absent part is empty. */
export function readConnectionUrl(text: string): ConnectionUrl | null {
  const start = START.exec(text);
  if (!start) return null;
  const rest = text.slice(start[0].length).trim().replace(/["']$/, '');
  // A password can have a `/`, a `?` or an `@` that should have been encoded, and a parameter can have an `@`.
  const parametersAt = rest.search(/\?[\w-]+=/);
  const at = (parametersAt < 0 ? rest : rest.slice(0, parametersAt)).lastIndexOf('@');
  const account = at < 0 ? '' : rest.slice(0, at);
  const colon = account.indexOf(':');
  const place = rest.slice(at + 1);
  const [, host = '', port = '', database = ''] = PLACE.exec(place) ?? [];
  const parameters = new URLSearchParams(place.includes('?') ? place.slice(place.indexOf('?') + 1).split('#')[0] : '');
  const sslMode = parameters.get('sslmode') ?? parameters.get('ssl-mode') ?? parameters.get('ssl') ?? '';
  return {
    type: /^p/i.test(start[1]) ? 'postgresql' : 'mysql',
    host: decoded(host.replace(/^\[|\]$/g, '')),
    port,
    user: decoded(colon < 0 ? account : account.slice(0, colon)) || parameters.get('user') || '',
    password: colon < 0 ? parameters.get('password') ?? '' : decoded(account.slice(colon + 1)),
    database: decoded(database),
    sslMode: SSL[sslMode.toLowerCase()] ?? null,
  };
}
