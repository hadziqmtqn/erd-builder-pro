import { useEffect, useRef, useState } from 'react';
import { Connecting, StartFailed } from '@/components/entry/StartScreens';
import { getInstallMode, setAuthToken } from '@/lib/api';
import { cliLogFile, cliOs, desktopLogFile, osOf } from '@/lib/server-log';
import { askLocalServer, type StartFailure } from '@/lib/start-failure';

const ATTEMPTS = 20;
const WAIT_MS = 1000;

/** Desktop and CLI sign in by themselves, so they have no login: this waits for their server, or says why it cannot start. */
export function InstalledAppStart({ onLogin }: { onLogin: (user?: unknown) => void }) {
  const [failure, setFailure] = useState<StartFailure | null>(null);
  // `App` gives a new function with every render, and that must not start the attempts again.
  const signIn = useRef(onLogin);
  useEffect(() => { signIn.current = onLogin; }, [onLogin]);

  useEffect(() => {
    let cancelled = false;
    const wait = async () => {
      for (let attempt = 1; !cancelled; attempt++) {
        const answer = await askLocalServer();
        if (cancelled) return;
        if (answer.kind === 'signed-in') {
          if (answer.token) setAuthToken(answer.token);
          signIn.current(answer.user);
          return;
        }
        if (answer.kind === 'failed' || attempt >= ATTEMPTS) return setFailure(answer.failure);
        await new Promise(resolve => setTimeout(resolve, WAIT_MS));
      }
    };
    void wait();
    return () => { cancelled = true; };
  }, []);

  if (!failure) return <Connecting />;
  return getInstallMode() === 'cli' ? <CliFailed failure={failure} /> : <DesktopFailed failure={failure} />;
}

const DATABASE_CAUSE = 'The local database could not be opened.';

function CliFailed({ failure }: { failure: StartFailure }) {
  return (
    <StartFailed
      cause={failure === 'database' ? DATABASE_CAUSE : 'The CLI server did not answer.'}
      whatToDo="Restart the CLI. If this happens again, open the newest server log."
      logFile={cliLogFile(cliOs())}
    />
  );
}

function DesktopFailed({ failure }: { failure: StartFailure }) {
  const [folders, setFolders] = useState<{ logDir: string; home: string }>();
  useEffect(() => {
    let cancelled = false;
    import('@tauri-apps/api/path')
      .then(async ({ appLogDir, homeDir }) => ({ logDir: await appLogDir(), home: await homeDir() }))
      .then(found => { if (!cancelled) setFolders(found); })
      .catch(() => { /* the usual folder of this system is shown */ });
    return () => { cancelled = true; };
  }, []);
  return (
    <StartFailed
      cause={failure === 'database' ? DATABASE_CAUSE : 'The local server did not answer.'}
      whatToDo="Restart the app. If this happens again, open the log file."
      logFile={desktopLogFile(osOf(navigator.userAgent), failure, folders)}
    />
  );
}
