import { DB_TYPES, serverAddress, type DbType } from './connections';

/** What the server answers when a database server or file could not be used: `server/lib/db-connectors/connection-problem.ts`. */
export interface ConnectionFailure { reason?: string; detail?: string }

export interface ConnectionProblem {
  title: string;
  help: string;
  /** What the database server or the driver said. */
  detail?: string;
  /** The field to look at first. */
  field?: 'host' | 'password' | 'tls' | 'file';
}

interface Target { type: DbType; host?: string | null; port?: string | number | null; user?: string | null }

/** The app itself did not answer. */
export const APP_PROBLEM: ConnectionProblem = { title: 'ERD Builder Pro could not finish this', help: 'Try again. If it keeps failing, restart the app.' };

/** The reasons that are the same whatever was being done. */
function knownProblem(reason: string | undefined, target: Target): ConnectionProblem | null {
  const at = serverAddress(target.type, target.host, target.port);
  switch (reason) {
    case 'unreachable':
      return { title: `Nothing answered at ${at}`, help: 'Check that the database server is running, and that the host and port are right.', field: 'host' };
    case 'credentials':
      return {
        title: `The password for ${target.user?.trim() || DB_TYPES[target.type].user} was not accepted`,
        help: `${DB_TYPES[target.type].name} at ${at} answered, so the host and port are right.`, field: 'password',
      };
    case 'tls':
      return { title: `TLS did not work with ${at}`, help: 'Check TLS under More options.', field: 'tls' };
    case 'missing-file':
      return { title: 'No file has this path', help: 'Check the path, or choose the file again.', field: 'file' };
    case 'file':
      return { title: 'This file could not be opened', help: 'It has to be a SQLite database that you can read.', field: 'file' };
    default:
      return null;
  }
}

export function connectProblem({ reason, detail }: ConnectionFailure, target: Target): ConnectionProblem {
  const known = knownProblem(reason, target);
  if (known) return { ...known, detail };
  // Without a detail the answer is not about the database server.
  if (!detail) return APP_PROBLEM;
  return { title: `Could not connect to ${serverAddress(target.type, target.host, target.port)}`, help: 'Check the settings of this connection, then try again.', detail };
}

export function readTablesProblem({ reason, detail }: ConnectionFailure, target: Target, database: string): ConnectionProblem {
  const known = knownProblem(reason, target);
  if (known) return { ...known, detail };
  return detail ? { title: `The tables of ${database} could not be read`, help: 'No DB Client was created. Check that this user may open the database.', detail } : APP_PROBLEM;
}

export function createDatabaseProblem({ detail }: ConnectionFailure, database: string): ConnectionProblem {
  return detail ? { title: `The database ${database} was not created`, help: 'Check that this user may create databases, or choose one from the list.', detail } : APP_PROBLEM;
}
