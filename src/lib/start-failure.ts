import { apiFetch } from './api';

/** Why an installed app (Desktop or CLI) cannot open: its own server does not answer, or it has no usable database. */
export type StartFailure = 'server' | 'database';

export type StartAnswer =
  | { kind: 'signed-in'; user: unknown; token?: string }
  | { kind: 'waiting'; failure: StartFailure }
  | { kind: 'failed'; failure: StartFailure };

/** Asks the local server once. It signs the user in by itself as soon as it can read its database. */
export async function askLocalServer(): Promise<StartAnswer> {
  let response: Response;
  try {
    response = await apiFetch('/api/me');
  } catch {
    return { kind: 'waiting', failure: 'server' };
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok && data.authenticated) return { kind: 'signed-in', user: data.user, token: data.token };
  // `db_error`: the database driver itself did not load, which no new attempt can change.
  if (response.status === 503 && data.db_error) return { kind: 'failed', failure: 'database' };
  return { kind: 'waiting', failure: 'database' };
}
