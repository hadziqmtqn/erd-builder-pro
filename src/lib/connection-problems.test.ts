import { describe, expect, it } from 'vitest';
import { APP_PROBLEM, connectProblem, createDatabaseProblem, readTablesProblem } from './connection-problems';

const mysql = { type: 'mysql', host: 'db', port: 3307, user: 'ani' } as const;

describe('why a connection did not work', () => {
  it('names the address when nothing answered', () => {
    expect(connectProblem({ reason: 'unreachable', detail: 'connect ECONNREFUSED' }, { ...mysql, port: null })).toEqual({
      title: 'Nothing answered at db:3306', help: 'Check that the database server is running, and that the host and port are right.', field: 'host', detail: 'connect ECONNREFUSED',
    });
    expect(connectProblem({ reason: 'unreachable' }, { ...mysql, host: '::1' }).title).toBe('Nothing answered at [::1]:3307');
    expect(connectProblem({ reason: 'unreachable' }, { ...mysql, type: 'postgresql', host: '/var/run/postgresql' }).title).toBe('Nothing answered at /var/run/postgresql');
  });

  it('names the user when the password was refused, never the password', () => {
    expect(connectProblem({ reason: 'credentials', detail: 'Access denied' }, mysql)).toMatchObject({
      title: 'The password for ani was not accepted', help: 'MySQL at db:3307 answered, so the host and port are right.', field: 'password',
    });
  });

  it('points to TLS and to the file', () => {
    expect(connectProblem({ reason: 'tls', detail: 'x' }, mysql).field).toBe('tls');
    expect(connectProblem({ reason: 'missing-file', detail: 'x' }, { type: 'sqlite', host: '/a.db' })).toMatchObject({ title: 'No file has this path', field: 'file' });
    expect(connectProblem({ reason: 'file', detail: 'x' }, { type: 'sqlite', host: '/a.db' })).toMatchObject({ title: 'This file could not be opened', field: 'file' });
  });

  it('gives the words of the server for anything else', () => {
    expect(connectProblem({ reason: 'other', detail: 'Too many connections' }, mysql)).toMatchObject({ title: 'Could not connect to db:3307', detail: 'Too many connections' });
  });

  it('does not blame the database when the app did not answer', () => {
    expect(connectProblem({}, mysql)).toBe(APP_PROBLEM);
    expect(readTablesProblem({}, mysql, 'shop')).toBe(APP_PROBLEM);
    expect(createDatabaseProblem({}, 'shop')).toBe(APP_PROBLEM);
  });

  it('names the database that could not be read or created', () => {
    expect(readTablesProblem({ reason: 'other', detail: 'no access' }, mysql, 'shop').title).toBe('The tables of shop could not be read');
    expect(readTablesProblem({ reason: 'unreachable', detail: 'x' }, mysql, 'shop').title).toBe('Nothing answered at db:3307');
    expect(createDatabaseProblem({ detail: 'permission denied' }, 'shop')).toMatchObject({ title: 'The database shop was not created', detail: 'permission denied' });
  });
});
