export type Problem = { title: string; text: string };

const NET: Problem = { title: 'The server could not be reached', text: 'Check your connection, then try again.' };
const DOWN: Problem = { title: 'The server could not finish this', text: 'Try again. If it keeps failing, tell your administrator.' };
const MANY: Problem = { title: 'Too many attempts', text: 'Wait a few minutes, then try again.' };
const LICENSE: Problem = { title: 'The license of this server is not active', text: 'Ask your administrator to check the license.' };

/**
 * Why the server refuses a login although the password is right: the codes of a 403. It checks these only after the
 * password, so no message here tells a stranger that an account exists.
 */
const REFUSED: Record<string, Problem> = {
  MEMBER_INACTIVE: { title: 'Your membership is not active', text: 'Ask your administrator to restore your access.' },
  TEAM_INACTIVE: { title: 'Your team is not active', text: 'Ask your administrator to make it active again.' },
  INSTANCE_CAPACITY_EXCEEDED: { title: 'This server has more users than its license allows', text: 'Ask your administrator to check the license.' },
  LICENSE_EXPIRED_OR_INVALID: LICENSE,
  TEAM_INTEGRITY_UNAVAILABLE: LICENSE,
};

export const UNREACHABLE = NET;

/** A failure that is not about what the user typed, in every form before the app. */
export const problemOfStatus = (status: number): Problem => status === 429 ? MANY : DOWN;

/**
 * `null`: the email or the password is wrong. The server gives that one answer for an unknown email, a wrong password
 * and an account that is locked for a while, and the login must not say more.
 */
export function loginProblem(status: number, code?: string): Problem | null {
  if (status === 400 || status === 401) return null;
  // A 403 without one of these codes comes from a proxy, a firewall or the check of the origin.
  return (status === 403 && REFUSED[code ?? '']) || problemOfStatus(status);
}
