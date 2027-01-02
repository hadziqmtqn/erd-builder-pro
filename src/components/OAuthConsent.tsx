import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { EntryCard, EntryPage, EntryProblem, EntryTitle } from '@/components/entry/EntryPage';
import { ConsentDetails, type AuthorizationDetails } from '@/components/login/ConsentDetails';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';
import type { Problem } from '@/lib/login-problems';
import { cn } from '@/lib/utils';

const TITLE = 'Authorize MCP access';
type Decision = 'approve' | 'deny';
type Failure = Problem & { isFinal: boolean };

const requestPath = (id: string) => `/api/oauth/authorizations/${encodeURIComponent(id)}`;

/** A request is open for ten minutes and takes one answer, so only some failures are worth another try. */
function failureOf(status: number, clientName: string): Failure {
  const startAgain = `Start the connection again from ${clientName}.`;
  if (status === 404) return { title: 'This request has expired', text: startAgain, isFinal: true };
  if (status === 409) return { title: 'This request was already decided', text: startAgain, isFinal: true };
  return { title: 'Your answer was not sent', text: `Try again. If it keeps failing, start the connection again from ${clientName}.`, isFinal: false };
}

async function loadRequest(id: string): Promise<AuthorizationDetails | { redirect_url: string }> {
  const response = await apiFetch(requestPath(id), { cache: 'no-store' });
  if (!response.ok) throw new Error(`The authorization request answered ${response.status}`);
  return response.json();
}

export function OAuthConsent() {
  const [id] = useState(() => new URLSearchParams(window.location.search).get('authorization_id') || '');
  const [details, setDetails] = useState<AuthorizationDetails | null>(null);
  const [couldNotLoad, setCouldNotLoad] = useState(!id);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    loadRequest(id)
      .then(answer => {
        if (cancelled) return;
        if ('redirect_url' in answer) window.location.assign(answer.redirect_url);
        else setDetails(answer);
      })
      .catch(() => { if (!cancelled) setCouldNotLoad(true); });
    return () => { cancelled = true; };
  }, [id]);

  if (details) return <ConsentRequest id={id} details={details} />;
  return (
    <EntryPage className="max-w-120 gap-5">
      <EntryCard title={TITLE}>
        {couldNotLoad
          ? <EntryProblem title="This request could not be loaded" text="Nothing was allowed. Start the connection again from the app that sent you here." />
          : <ConsentSkeleton />}
      </EntryCard>
    </EntryPage>
  );
}

function ConsentSkeleton() {
  return (
    <div role="status" className="grid gap-4.5">
      <span className="sr-only">Loading the request</span>
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-16" />
      <Skeleton className="h-4 w-37/100" />
      <Skeleton className="h-4" />
      <Skeleton className="h-4 w-5/9" />
    </div>
  );
}

function ConsentRequest({ id, details }: { id: string; details: AuthorizationDetails }) {
  const [sending, setSending] = useState<Decision | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const clientName = details.client.name;
  const canWrite = details.scope.split(/\s+/).includes('mcp:write');

  const decide = async (decision: Decision) => {
    setSending(decision);
    setFailure(null);
    try {
      const response = await apiFetch(`${requestPath(id)}/${decision}`, { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.redirect_url) {
        // The buttons stay as they are until the browser has left this page.
        window.location.assign(data.redirect_url);
        return;
      }
      setFailure(failureOf(response.status, clientName));
    } catch {
      setFailure(failureOf(0, clientName));
    }
    setSending(null);
  };

  const answer = (decision: Decision, label: string) => (
    <Button
      size="lg" variant={decision === 'deny' ? 'outline' : 'default'} disabled={Boolean(sending) || failure?.isFinal}
      className="h-auto min-h-10.5 w-full whitespace-normal py-1.5 leading-tight max-md:px-2 pointer-coarse:h-auto pointer-coarse:min-h-11"
      onClick={() => decide(decision)}
    >
      {sending === decision ? <><Loader2 aria-hidden className="size-4 animate-spin" />Sending</> : label}
    </Button>
  );

  return (
    <EntryPage className="min-h-100 max-w-120 shrink gap-5">
      <Card className="min-h-0 gap-0 p-0">
        <div className="shrink-0 px-6 pt-6 pb-4 max-md:px-4.5 max-md:pt-5 max-md:pb-3.5">
          <EntryTitle title={TITLE}>
            {canWrite
              ? `${clientName} wants to read your ERD Builder Pro workspace and propose changes to it.`
              : `${clientName} wants read-only access to your ERD Builder Pro workspace.`}
          </EntryTitle>
        </div>
        <ConsentDetails details={details} canWrite={canWrite} />
        <div className={cn('grid shrink-0 grid-cols-1 gap-3 border-t px-6 pt-3.5 pb-5 max-md:px-4.5 max-md:pt-3 max-md:pb-4', failure && 'pt-3')}>
          {failure && <EntryProblem title={failure.title} text={failure.text} />}
          <div className="grid grid-cols-2 gap-2.5">
            {answer('deny', 'Deny')}
            {answer('approve', canWrite ? 'Allow access' : 'Allow read-only access')}
          </div>
        </div>
      </Card>
    </EntryPage>
  );
}
