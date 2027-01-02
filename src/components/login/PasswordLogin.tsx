import { useRef, useState, type FormEvent } from 'react';
import { EntryCard, EntryForm, EntryPage, EntryProblem } from '@/components/entry/EntryPage';
import { EntryField, EntryHint, EntrySubmit, PasswordField } from '@/components/entry/EntryField';
import { Button } from '@/components/ui/button';
import { apiFetch, setAuthToken } from '@/lib/api';
import { loginProblem, UNREACHABLE, type Problem } from '@/lib/login-problems';

const HELP_URL = 'https://docs.erdbuilderpro.com/';

type Wrong = { email?: string; password?: string; both?: string };

/** The login of Self-host. `onGuest` is given only when this server allows guests. */
export function PasswordLogin({ onLogin, onGuest }: { onLogin: (user?: unknown) => void; onGuest?: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState<Wrong>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [isSending, setIsSending] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  const typed = (field: 'email' | 'password') => {
    setWrong(current => current.both ? {} : { ...current, [field]: undefined });
    setProblem(null);
  };

  const send = async () => {
    const response = await apiFetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      if (data.token) setAuthToken(data.token);
      onLogin(data.user);
      return;
    }
    const found = loginProblem(response.status, data.code);
    setProblem(found);
    if (found) return;
    setWrong({ both: 'Email or password is incorrect.' });
    passwordInput.current?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSending) return;
    setProblem(null);
    const missing: Wrong = {
      email: email.trim() ? undefined : 'Enter your email.',
      password: password ? undefined : 'Enter your password.',
    };
    setWrong(missing);
    if (missing.email || missing.password) {
      (missing.email ? emailInput : passwordInput).current?.focus();
      return;
    }
    setIsSending(true);
    try {
      await send();
    } catch {
      setProblem(UNREACHABLE);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <EntryPage footer={
      <a href={HELP_URL} target="_blank" rel="noreferrer" className="rounded-xs text-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/55 pointer-coarse:-my-3 pointer-coarse:py-3">
        Help and documentation
      </a>
    }>
      <EntryCard title="Login to your account">
        <EntryForm onSubmit={submit}>
          <EntryField
            inputRef={emailInput} label="Email" type="email" name="email" autoComplete="username" placeholder="name@company.com"
            value={email} onChange={event => { setEmail(event.target.value); typed('email'); }}
            readOnly={isSending} error={wrong.email} aria-invalid={Boolean(wrong.email || wrong.both) || undefined}
          />
          <PasswordField
            inputRef={passwordInput} label="Password" name="password" autoComplete="current-password"
            value={password} onChange={event => { setPassword(event.target.value); typed('password'); }}
            readOnly={isSending} error={wrong.password ?? wrong.both}
          />
          {problem && <EntryProblem {...problem} />}
          <EntrySubmit busy={isSending && 'Logging in'}>Login</EntrySubmit>
          {onGuest && (
            <div className="grid gap-2">
              <Button variant="outline" size="lg" className="w-full" disabled={isSending} onClick={onGuest}>Try as Guest</Button>
              <EntryHint className="text-center text-balance">Guest files stay in this browser only.</EntryHint>
            </div>
          )}
          <p className="text-center text-sm text-balance text-muted-foreground">Forgot your password? Your administrator can reset it.</p>
        </EntryForm>
      </EntryCard>
    </EntryPage>
  );
}
