import type { ReactNode } from 'react';
import { CloudOff, Trash2, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { emptyText } from '@/lib/trash';

function Message({ icon: Icon, title, role, children }: { icon?: LucideIcon; title: string; role: 'alert' | 'status'; children: ReactNode }) {
  return (
    <div role={role} className="grid shrink-0 justify-items-center gap-1 px-6 py-18 text-center text-sm">
      {Icon && <Icon aria-hidden="true" className="mb-2.5 size-6 text-muted-foreground" />}
      <p className={Icon ? 'text-base font-medium' : 'font-medium'}>{title}</p>
      {children}
    </div>
  );
}

export const TrashEmpty = ({ days }: { days: number }) => <Message icon={Trash2} role="status" title="Trash is empty"><p className="text-muted-foreground">{emptyText(days)}</p></Message>;

export const TrashFailed = ({ onRetry }: { onRetry: () => void }) => (
  <Message icon={CloudOff} role="alert" title="Trash did not load">
    <p className="text-muted-foreground">The server did not answer. Nothing was deleted or changed.</p>
    <Button variant="secondary" className="mt-3 pointer-coarse:h-11" onClick={onRetry}>Try again</Button>
  </Message>
);

export const TrashNoHit = ({ onClear }: { onClear: () => void }) => (
  <Message role="status" title="Nothing in Trash matches that"><Button variant="secondary" className="mt-2 pointer-coarse:h-11" onClick={onClear}>Show everything</Button></Message>
);

export function TrashSkeleton() {
  return (
    <div aria-busy="true" className="shrink-0 divide-y divide-border rounded-xl bg-card shadow-card ring-1 ring-border">
      <span className="sr-only" role="status">Loading Trash</span>
      {['w-40', 'w-52', 'w-36', 'w-44', 'w-48'].map(width => (
        <div key={width} aria-hidden="true" className="flex h-14.5 items-center gap-3.5 px-4">
          <Skeleton className="size-4 rounded-sm" /><div className="grid flex-1 gap-2"><Skeleton className={`h-3.5 ${width}`} /><Skeleton className="h-3 w-24" /></div><Skeleton className="h-3.5 w-24" />
        </div>
      ))}
    </div>
  );
}
