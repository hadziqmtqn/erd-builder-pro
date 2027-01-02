import { useRef, useState, type FormEvent } from 'react';
import { EntryCard, EntryForm, EntryPage, EntryProblem } from '@/components/entry/EntryPage';
import { EntrySubmit, PasswordField } from '@/components/entry/EntryField';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { problemOfStatus, UNREACHABLE, type Problem } from '@/lib/login-problems';
import { LINK_STOP_OF_CODE, LINK_STOPS, type LinkStop } from '@/lib/sso-problems';

const TITLE = 'Link your existing Cloud account';

interface LinkAccountProps {
  onLinked: (user?: unknown) => void;
  /** Back to the sign-in card; `hasFailed` when the server could not finish the link. */
  onLeave: (hasFailed?: boolean) => void;
}

/** The email of this sign-in already has a Cloud account from before, and its password proves that it is the same person. */
export function LinkAccount({ onLinked, onLeave }: LinkAccountProps) {
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState<string>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [stop, setStop] = useState<LinkStop | null>(null);
  const [isSending, setIsSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const refuse = (message: string) => {
    setWrong(message);
    input.current?.focus();
  };

  const send = async () => {
    const response = await apiFetch('/api/sso/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) return onLinked(data.user);
    const stopped = LINK_STOP_OF_CODE[data.code];
    if (stopped) return setStop(stopped);
    if (data.code === 'SSO_LINK_FAILED') return onLeave(true);
    // A password longer than any real one is refused before it is compared.
    if (data.code === 'SSO_LINK_PASSWORD' || response.status === 400) return refuse('This password is not correct. Try again.');
    setProblem(problemOfStatus(response.status));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSending) return;
    setProblem(null);
    if (!password) return refuse('Enter your current Cloud password.');
    setWrong(undefined);
    setIsSending(true);
    try {
      await send();
    } catch {
      setProblem(UNREACHABLE);
    } finally {
      setIsSending(false);
    }
  };

  if (stop) {
    const { action, canRetry, ...why } = LINK_STOPS[stop];
    return (
      <EntryPage>
        <EntryCard title={TITLE}>
          <EntryProblem {...why} />
          <Button size="lg" variant={canRetry ? 'default' : 'outline'} className="w-full" onClick={() => onLeave()}>{action}</Button>
        </EntryCard>
      </EntryPage>
    );
  }

  return (
    <EntryPage>
      <EntryCard title={TITLE} description="Your email already belongs to a Cloud account. Enter the password of that account to confirm it is yours.">
        <EntryForm onSubmit={submit}>
          <PasswordField
            inputRef={input} label="Current Cloud password" name="password" autoComplete="current-password"
            hint="This is not the password for the ERD Builder Pro account site."
            value={password} onChange={event => { setPassword(event.target.value); setWrong(undefined); setProblem(null); }}
            readOnly={isSending} error={wrong}
          />
          {problem && <EntryProblem {...problem} />}
          <div className="grid gap-2">
            <EntrySubmit busy={isSending && 'Verifying account'}>Verify and link account</EntrySubmit>
            <Button variant="ghost" size="lg" className="w-full" disabled={isSending} onClick={() => onLeave()}>Cancel</Button>
          </div>
        </EntryForm>
      </EntryCard>
    </EntryPage>
  );
}
