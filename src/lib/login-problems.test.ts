import { describe, expect, it } from 'vitest';
import { loginProblem, problemOfStatus } from './login-problems';

describe('ERD-014.23 why a login is refused', () => {
  it('says the same for an unknown email, a wrong password, a locked account and an email that cannot be one', () => {
    expect(loginProblem(401)).toBeNull();
    expect(loginProblem(400)).toBeNull();
  });

  it.each([
    ['MEMBER_INACTIVE', 'Your membership is not active'],
    ['TEAM_INACTIVE', 'Your team is not active'],
    ['INSTANCE_CAPACITY_EXCEEDED', 'This server has more users than its license allows'],
    ['LICENSE_EXPIRED_OR_INVALID', 'The license of this server is not active'],
    ['TEAM_INTEGRITY_UNAVAILABLE', 'The license of this server is not active'],
  ])('keeps the reason %s, which the server gives only for the right password', (code, title) => {
    expect(loginProblem(403, code)?.title).toBe(title);
  });

  it('does not blame the license for a 403 of a proxy or a firewall', () => {
    expect(loginProblem(403)?.title).toBe('The server could not finish this');
    expect(loginProblem(403, 'SOMETHING_ELSE')?.title).toBe('The server could not finish this');
  });

  it('tells too many attempts from a server that failed', () => {
    expect(loginProblem(429)?.title).toBe('Too many attempts');
    expect(loginProblem(500)?.title).toBe('The server could not finish this');
    expect(problemOfStatus(503)).toBe(problemOfStatus(500));
  });
});
