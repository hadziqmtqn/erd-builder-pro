import { useRef, useState, type FormEvent } from 'react';
import { EntryCard, EntryForm, EntryPage, EntryProblem } from '@/components/entry/EntryPage';
import { EntrySubmit, PasswordField } from '@/components/entry/EntryField';
import { apiFetch } from '@/lib/api';
import { problemOfStatus, UNREACHABLE, type Problem } from '@/lib/login-problems';

const MIN_LENGTH = 8;
/** The server refuses anything longer before it looks at it. */
const MAX_LENGTH = 128;
const NOT_TEMPORARY = 'This is not the temporary password you were given.';
const FIELDS = ['temporary', 'next', 'repeated'] as const;
type FieldName = typeof FIELDS[number];
type Texts = Record<FieldName, string>;

function whatIsWrong({ temporary, next, repeated }: Texts): Partial<Texts> {
  const wrong: Partial<Texts> = {};
  if (!temporary) wrong.temporary = 'Enter the temporary password you were given.';
  if (temporary.length > MAX_LENGTH) wrong.temporary = NOT_TEMPORARY;
  if (next.length < MIN_LENGTH) wrong.next = 'Use at least 8 characters.';
  if (next.length > MAX_LENGTH) wrong.next = 'Use at most 128 characters.';
  if (repeated !== next) wrong.repeated = 'This does not match the new password.';
  return wrong;
}

/** A user with a temporary password sees only this: the server refuses everything else until a new one is saved. */
export function ForcePasswordChange({ user, onComplete }: { user: any; onComplete: (user: any) => void }) {
  const [texts, setTexts] = useState<Texts>({ temporary: '', next: '', repeated: '' });
  const [wrong, setWrong] = useState<Partial<Texts>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [areShown, setAreShown] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const inputs = useRef<Partial<Record<FieldName, HTMLInputElement | null>>>({});

  const refuse = (found: Partial<Texts>) => {
    setWrong(found);
    const first = FIELDS.find(name => found[name]);
    if (first) inputs.current[first]?.focus();
  };

  const send = async () => {
    const response = await apiFetch('/api/account', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: texts.temporary, newPassword: texts.next }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok) return onComplete({ ...user, ...body.user, mustChangePassword: false });
    if (body.code === 'CURRENT_PASSWORD_INCORRECT') return refuse({ temporary: NOT_TEMPORARY });
    setProblem(problemOfStatus(response.status));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSending) return;
    setProblem(null);
    const found = whatIsWrong(texts);
    refuse(found);
    if (FIELDS.some(name => found[name])) return;
    setIsSending(true);
    try {
      await send();
    } catch {
      setProblem(UNREACHABLE);
    } finally {
      setIsSending(false);
    }
  };

  const field = (name: FieldName) => ({
    inputRef: (input: HTMLInputElement | null) => { inputs.current[name] = input; },
    value: texts[name],
    onChange: (event: { target: { value: string } }) => {
      const text = event.target.value;
      setTexts(current => ({ ...current, [name]: text }));
      // The repeated password is compared with the new one, so a change of either one can make it right.
      setWrong(current => ({ ...current, [name]: undefined, ...(name === 'next' && { repeated: undefined }) }));
      setProblem(null);
    },
    error: wrong[name],
    readOnly: isSending,
    shown: areShown,
    onShownChange: setAreShown,
  });

  return (
    <EntryPage>
      <EntryCard title="Change your password" description="You logged in with a temporary password. Choose a new one to continue.">
        <EntryForm onSubmit={submit}>
          <PasswordField {...field('temporary')} label="Temporary password" autoComplete="current-password" />
          <PasswordField {...field('next')} label="New password" autoComplete="new-password" hint="At least 8 characters." />
          <PasswordField {...field('repeated')} label="Confirm new password" autoComplete="new-password" />
          {problem && <EntryProblem {...problem} />}
          <EntrySubmit busy={isSending && 'Saving'}>Save new password</EntrySubmit>
        </EntryForm>
      </EntryCard>
    </EntryPage>
  );
}
