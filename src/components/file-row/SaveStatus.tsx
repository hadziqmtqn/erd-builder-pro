import { CircleCheck, CircleX, Pencil, WifiOff } from 'lucide-react';
import type { SaveStatus as Status } from '@/lib/save-status';

const TEXT = 'min-w-9.5 @max-[640px]/filebar:sr-only';

/** Whether the changes of a file are in the database. It is always there, not only when something goes wrong. */
export function SaveStatus({ status, isGuest, onRetry }: { status: Status | null; isGuest: boolean; onRetry: () => void }) {
  return (
    <span role="status" className="flex shrink-0 items-center gap-1.25 text-[13px] text-muted-foreground [&_svg]:size-3.75 [&_svg]:shrink-0">
      {status === 'saved' && <span className="contents" title={isGuest ? 'Saved in this browser' : undefined}>
        <CircleCheck aria-hidden="true" className="animate-in text-success zoom-in-75 duration-150" /><span className={TEXT}>Saved</span>
      </span>}
      {status === 'saving' && <><SavingIcon /><span className={TEXT}>Saving</span></>}
      {status === 'editing' && <><Pencil aria-hidden="true" /><span className={TEXT}>Editing</span></>}
      {status === 'offline' && <><WifiOff aria-hidden="true" className="text-warning" /><span className={TEXT}>Saved in this browser</span></>}
      {status === 'failed' && (
        <button type="button" onClick={onRetry} title="Not in the database yet. Your changes are kept in this browser. Click to try again."
          className="-ml-1 flex cursor-pointer items-center gap-1 rounded-full py-0.5 pr-1.75 pl-1 font-medium text-destructive outline-none hover:bg-destructive/11 focus-visible:ring-2 focus-visible:ring-ring">
          <CircleX aria-hidden="true" />Not saved
        </button>
      )}
    </span>
  );
}

/** A ring with three dots that wave; the dots stand still for people who asked for less motion. */
const SavingIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    {[7, 12, 17].map((x, index) => (
      <circle key={x} cx={x} cy="12" r="1.7" className="saving-dot fill-foreground stroke-none" style={{ animationDelay: `${index * 130}ms` }} />
    ))}
  </svg>
);
