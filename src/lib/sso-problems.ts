import type { Problem } from './login-problems';

/** What the Cloud server says when a sign-in comes back without a session: `?sso_error=<code>` (`server/routes/auth/sso.ts`). */
export type SsoOutcome = 'cancelled' | 'expired' | 'conflict' | 'failed';

export const SSO_OUTCOMES: Record<SsoOutcome, Problem> = {
  cancelled: { title: 'Sign-in was cancelled', text: 'Nothing was changed.' },
  expired: { title: 'This sign-in took too long', text: 'Start again with the button below.' },
  conflict: { title: 'This sign-in conflicts with another Cloud account', text: 'Trying again will not help. Contact the Cloud administrator.' },
  failed: { title: 'Sign-in was not completed', text: 'Use the button below to try again. If it keeps failing, contact the Cloud administrator.' },
};

/** Never the text of the address: anyone can write a link with their own message in it. */
export const ssoOutcomeOf = (code: string | null): SsoOutcome | null =>
  code === null ? null : Object.hasOwn(SSO_OUTCOMES, code) ? code as SsoOutcome : 'failed';

/** Why an old Cloud account cannot be linked. Typing the password again changes none of these. */
export type LinkStop = 'late' | 'used' | 'own';

export const LINK_STOPS: Record<LinkStop, Problem & { action: string; canRetry: boolean }> = {
  late: { title: 'Time is up', text: 'Linking must be finished within 15 minutes. Your account was not changed.', action: 'Start again', canRetry: true },
  used: { title: 'This Cloud account is already linked', text: 'It is linked to a different sign-in. Contact the Cloud administrator.', action: 'Back to sign-in', canRetry: false },
  own: { title: 'This sign-in already has a Cloud account', text: 'So it cannot be linked to another one. Contact the Cloud administrator.', action: 'Back to sign-in', canRetry: false },
};

export const LINK_STOP_OF_CODE: Record<string, LinkStop | undefined> = {
  SSO_LINK_EXPIRED: 'late',
  SSO_LINK_ACCOUNT_TAKEN: 'used',
  SSO_LINK_IDENTITY_TAKEN: 'own',
};
