import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { EntryCard, EntryPage } from './EntryPage';

/** A quick answer needs no screen: it would only flash. */
const SHOW_AFTER_MS = 300;
let isOnScreen = false;

/** True at once when another start screen is still there while this one takes its place, so nothing blinks. */
function useIsSlow() {
  const [isSlow, setIsSlow] = useState(() => isOnScreen);
  useEffect(() => {
    if (!isSlow) {
      const timer = setTimeout(() => setIsSlow(true), SHOW_AFTER_MS);
      return () => clearTimeout(timer);
    }
    isOnScreen = true;
    return () => { isOnScreen = false; };
  }, [isSlow]);
  return isSlow;
}

/** The first screen in every mode, until the server has answered. */
export function Connecting() {
  const isSlow = useIsSlow();
  return (
    <main className="flex h-svh w-full flex-col items-center justify-center gap-2.5 bg-background pb-12">
      {isSlow && <>
        <img src="/favicon.svg" alt="" className="size-12" />
        <p className="text-base font-semibold">ERD Builder Pro</p>
        <p role="status" className="mt-1.5 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 animate-spin" />Connecting
        </p>
      </>}
    </main>
  );
}

export function StartFailed({ cause, whatToDo, logFile }: { cause: string; whatToDo: string; logFile: string }) {
  return (
    <EntryPage>
      <EntryCard title="ERD Builder Pro could not start" description={<span role="alert">{cause}</span>}>
        <dl className="grid gap-3.5 text-sm">
          <div className="grid gap-0.75">
            <dt className="text-[13px] text-muted-foreground">What to do</dt>
            <dd>{whatToDo}</dd>
          </div>
          <div className="grid gap-0.75">
            <dt className="text-[13px] text-muted-foreground">Log file</dt>
            <dd className="font-mono text-[13px] wrap-anywhere select-text">{logFile}</dd>
          </div>
        </dl>
      </EntryCard>
    </EntryPage>
  );
}
