import { useCallback, useEffect, useState } from 'react';
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { apiFetch, clearAuthToken } from '../lib/api';
import { ACCOUNT_MATCH_RESOLVED_EVENT, ACCOUNT_MISMATCH_EVENT, type AccountMatch, toAccountMatch } from '../lib/accountMatch';

/**
 * Asks the user to pick an account when this browser is signed in to a different SaaS account than the
 * Cloud session (CLD-012). The server already holds writes; this dialog only lets the user leave that state.
 */
export function AccountMatchDialog({ user }: { user: { name?: string | null; email?: string | null; isSso?: boolean } | null }) {
  const [status, setStatus] = useState<AccountMatch>('unknown');
  const [busy, setBusy] = useState<'continue' | 'switch' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enabled = Boolean(user?.isSso);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await apiFetch('/api/me');
      if (!res.ok) return;
      const body = await res.json();
      if (body?.authenticated) setStatus(toAccountMatch(body.account_match));
    } catch { /* offline: keep the last known status */ }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const onMismatch = () => { void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(ACCOUNT_MISMATCH_EVENT, onMismatch);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(ACCOUNT_MISMATCH_EVENT, onMismatch);
    };
  }, [enabled, refresh]);

  const accountName = user?.name || user?.email || 'this account';

  const continueAsCloudAccount = async () => {
    setBusy('continue');
    setError(null);
    try {
      const res = await apiFetch('/api/account-match/continue', { method: 'POST' });
      const body = res.ok ? await res.json() : null;
      const next = toAccountMatch(body?.account_match);
      setStatus(next);
      if (next !== 'mismatch') window.dispatchEvent(new Event(ACCOUNT_MATCH_RESOLVED_EVENT));
      else setError('Could not confirm the account. Try again.');
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const signInWithOtherAccount = async () => {
    setBusy('switch');
    setError(null);
    try {
      await apiFetch('/api/logout', { method: 'POST' });
    } catch { /* the SSO login below still replaces the session */ }
    clearAuthToken();
    window.location.assign('/api/sso/login');
  };

  return (
    <AlertDialog open={enabled && status === 'mismatch'} onOpenChange={() => { /* only the two choices close it */ }}>
      <AlertDialogContent size="sm" className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>Different account in this browser</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogDescription className="text-sm leading-relaxed text-muted-foreground">
            You're working as <span className="font-medium text-foreground">{accountName}</span>, but this browser is signed in
            to a different ERDBPro account. Choose which account to use before anything is saved.
          </AlertDialogDescription>
          {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        </AlertDialogBody>
        <AlertDialogFooter className="flex-col gap-2 sm:flex-col">
          <Button onClick={continueAsCloudAccount} disabled={busy !== null} className="w-full">
            {busy === 'continue' ? 'Continuing…' : `Continue as ${accountName}`}
          </Button>
          <Button variant="outline" onClick={signInWithOtherAccount} disabled={busy !== null} className="w-full">
            {busy === 'switch' ? 'Signing in…' : 'Sign in with the other account'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
