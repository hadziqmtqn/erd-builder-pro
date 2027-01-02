import type { ReactNode } from 'react';
import { CloudOff } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** A Project without files, or without files of this type. */
export function NoFiles({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col items-center gap-1 rounded-xl bg-card px-6 py-14 text-center shadow-card ring-1 ring-border">
      <p className="text-[17px] font-semibold">{title}</p>
      {children && <p className="max-w-md text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-3.5">{action}</div>}
    </div>
  );
}

export const NoFilesFound = () => <p role="status" className="shrink-0 py-6 text-center text-sm text-muted-foreground">No file has that name.</p>;

export function FilesFailed({ onRetry, what = 'files' }: { onRetry: () => void; what?: 'files' | 'images' }) {
  return (
    <div role="alert" className="flex shrink-0 flex-col items-center gap-1 rounded-xl bg-card px-6 py-14 text-center shadow-card ring-1 ring-border">
      <CloudOff aria-hidden="true" className="mb-2 size-6 text-muted-foreground" />
      <p className="text-[17px] font-semibold">The {what} did not load</p>
      <p className="text-sm text-muted-foreground">The server did not answer. Nothing was deleted or changed.</p>
      <Button variant="secondary" className="mt-3.5" onClick={onRetry}>Try again</Button>
    </div>
  );
}
