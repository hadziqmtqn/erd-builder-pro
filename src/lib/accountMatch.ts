/**
 * Cloud–SaaS account match on the client (CLD-012, contracts/cloud-account-match.md §4).
 * The server decides the status; the client only reacts to it.
 */
export type AccountMatch = 'unknown' | 'match' | 'mismatch';

/** Fired when a write came back 409 ACCOUNT_MISMATCH, so the dialog re-reads the status. */
export const ACCOUNT_MISMATCH_EVENT = 'erdbpro:account-mismatch';
/** Fired after the user chose to continue as the Cloud account, so held saves are sent again. */
export const ACCOUNT_MATCH_RESOLVED_EVENT = 'erdbpro:account-match-resolved';

export async function isAccountMismatchResponse(response: Response): Promise<boolean> {
  if (response.status !== 409) return false;
  try {
    const body = await response.clone().json();
    return body?.code === 'ACCOUNT_MISMATCH';
  } catch {
    return false;
  }
}

export function toAccountMatch(value: unknown): AccountMatch {
  return value === 'match' || value === 'mismatch' ? value : 'unknown';
}
