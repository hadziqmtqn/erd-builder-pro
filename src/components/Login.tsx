import { useEffect, useState } from 'react';
import { EntryCard, EntryPage, EntryProblem } from '@/components/entry/EntryPage';
import { Connecting } from '@/components/entry/StartScreens';
import { InstalledAppStart } from '@/components/login/InstalledAppStart';
import { PasswordLogin } from '@/components/login/PasswordLogin';
import { SetupAdmin } from '@/components/login/SetupAdmin';
import { SsoLogin } from '@/components/SsoLogin';
import { Button } from '@/components/ui/button';
import { apiFetch, isInstalledApp } from '@/lib/api';
import { problemOfStatus, UNREACHABLE, type Problem } from '@/lib/login-problems';

interface LoginProps {
  onLogin: (userData?: any) => void;
  onGuestLogin?: () => void;
}

export function Login(props: LoginProps) {
  return isInstalledApp() ? <InstalledAppStart onLogin={props.onLogin} /> : <ServerLogin {...props} />;
}

type AuthConfig = { guest_mode?: boolean; needs_setup?: boolean; auth_mode?: string; sso_configured?: boolean; sso_login_url?: string };

/** The server decides which login it has, so nothing is guessed while it has not said so. */
function ServerLogin({ onLogin, onGuestLogin }: LoginProps) {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const response = await apiFetch('/api/auth-config', { cache: 'no-store' });
      const answer: AuthConfig | null = response.ok ? await response.json() : null;
      if (cancelled) return;
      if (answer) setConfig(answer);
      else setProblem(problemOfStatus(response.status));
    };
    load().catch(() => { if (!cancelled) setProblem(UNREACHABLE); });
    return () => { cancelled = true; };
  }, [attempt]);

  if (problem) {
    return (
      <EntryPage>
        <EntryCard title="Login to your account">
          <EntryProblem {...problem} />
          <Button size="lg" className="w-full" onClick={() => { setProblem(null); setAttempt(count => count + 1); }}>Try again</Button>
        </EntryCard>
      </EntryPage>
    );
  }
  if (!config) return <Connecting />;
  if (config.auth_mode === 'sso') {
    return <SsoLogin configured={config.sso_configured !== false} loginUrl={config.sso_login_url ?? '/api/sso/login'} onLogin={onLogin} />;
  }
  const onGuest = config.guest_mode === true ? onGuestLogin : undefined;
  return config.needs_setup ? <SetupAdmin onLogin={onLogin} onGuest={onGuest} /> : <PasswordLogin onLogin={onLogin} onGuest={onGuest} />;
}
