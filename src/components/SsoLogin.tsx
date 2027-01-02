import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { EntryCard, EntryPage, EntryProblem } from '@/components/entry/EntryPage';
import { EntryHint } from '@/components/entry/EntryField';
import { LinkAccount } from '@/components/login/LinkAccount';
import { Alert, AlertText } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { getApiBaseUrl } from '@/lib/api';
import { SSO_OUTCOMES, ssoOutcomeOf, type SsoOutcome } from '@/lib/sso-problems';

interface SsoLoginProps {
  configured: boolean;
  loginUrl: string;
  onLogin: (userData?: unknown) => void;
}

const addressParam = (name: string) =>
  typeof window === 'undefined' ? null : new URL(window.location.href).searchParams.get(name);

/** So a reload, a bookmark or a shared address does not show it again. */
function forgetAddressParam(name: string) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(name)) return;
  url.searchParams.delete(name);
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
}

/** Cloud has no password of its own: one button to the account site, and what that site or the server answered. */
export function SsoLogin({ configured, loginUrl, onLogin }: SsoLoginProps) {
  const [isLinking, setIsLinking] = useState(() => addressParam('sso_link') === 'required');
  const [outcome, setOutcome] = useState<SsoOutcome | null>(() => ssoOutcomeOf(addressParam('sso_error')));
  useEffect(() => forgetAddressParam('sso_error'), []);

  const stopLinking = () => {
    forgetAddressParam('sso_link');
    setIsLinking(false);
  };

  if (isLinking) {
    return (
      <LinkAccount
        onLinked={user => { stopLinking(); onLogin(user); }}
        onLeave={hasFailed => { stopLinking(); setOutcome(hasFailed ? 'failed' : null); }}
      />
    );
  }

  return (
    <EntryPage>
      <EntryCard title="Sign in to ERD Builder Pro Cloud" description="Design database diagrams, flowcharts, and notes in one place.">
        <SignInNotice configured={configured} outcome={outcome} />
        <div className="grid gap-3">
          <Button
            size="lg" className="w-full" variant={outcome === 'conflict' ? 'outline' : 'default'} disabled={!configured}
            onClick={() => window.location.assign(`${getApiBaseUrl()}${loginUrl}`)}
          >
            Sign in or create an account<ExternalLink aria-hidden data-icon="inline-end" className="size-4" />
          </Button>
          <EntryHint className="text-center text-balance">
            You continue on the ERD Builder Pro account site, then come back here. Your account and plan are managed there.
          </EntryHint>
        </div>
      </EntryCard>
    </EntryPage>
  );
}

function SignInNotice({ configured, outcome }: { configured: boolean; outcome: SsoOutcome | null }) {
  if (!configured) return <EntryProblem title="Sign-in is not available yet" text="SSO configuration is incomplete." />;
  if (!outcome) return null;
  const { title, text } = SSO_OUTCOMES[outcome];
  if (outcome === 'cancelled') return <Alert><AlertText title={title}>{text}</AlertText></Alert>;
  return <EntryProblem title={title} text={text} />;
}
