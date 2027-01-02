import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ExternalLink, OctagonX } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { useIsSlow } from '@/components/OpeningFile';
import { Meter } from '@/components/StorageMeter';
import { Alert, AlertText } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiFetch } from '@/lib/api';
import { formatBytes } from '@/lib/storage-size';
import { cn } from '@/lib/utils';
import { countOfImages, creditsText, shareUsed, storageText, storageWarning, type Usage } from '@/lib/usage';

/** Storage and AI credits of the active workspace (CLD-010, ERD-014.11). It loads each time it opens; every number comes from the server. */
export function UsageTab({ onClose }: { onClose?: () => void }) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [hasFailed, setHasFailed] = useState(false);

  const load = useCallback(async () => {
    setHasFailed(false);
    try {
      const response = await apiFetch('/api/cloud/usage');
      if (!response.ok) throw new Error('Usage did not load');
      setUsage(await response.json());
    } catch {
      setHasFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="grid gap-5 p-4 md:p-6">
      <div>
        <h2 className="text-lg font-semibold">Usage</h2>
        <p className="min-h-5 text-sm break-words text-muted-foreground">{usage && (usage.scope === 'team' ? `${usage.team_name ?? 'Your team'}. Everyone in the team shares this.` : 'Your Personal Workspace.')}</p>
      </div>
      {hasFailed ? (
        <Alert variant="destructive"><AlertText title="Usage did not load">Your files are fine. Try again in a moment.</AlertText><Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button></Alert>
      ) : usage ? <UsageCards usage={usage} onClose={onClose} /> : <UsageLoading />}
    </div>
  );
}

function Card({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-4 overflow-hidden rounded-xl bg-card p-4 text-sm shadow-card ring-1 ring-border">
      <div className="flex items-baseline justify-between gap-3"><h3 className="font-medium">{title}</h3>{note && <span className="text-muted-foreground">{note}</span>}</div>
      {children}
    </section>
  );
}

function UsageLoading() {
  const isSlow = useIsSlow();
  return (
    <>
      <p role="status" className="sr-only">Loading usage</p>
      <Card title="Storage">{isSlow && <><Skeleton className="h-7 w-48" /><Skeleton className="h-2 rounded-full" /><Skeleton className="h-3.5" /><Skeleton className="h-3.5" /></>}</Card>
      <Card title="AI credits">{isSlow && <><Skeleton className="h-7 w-36" /><Skeleton className="h-2 rounded-full" /></>}</Card>
    </>
  );
}

const Amount = ({ children }: { children: ReactNode }) => <p className="text-2xl leading-none font-semibold tracking-tight">{children}</p>;

function UsageCards({ usage, onClose }: { usage: Usage; onClose?: () => void }) {
  const navigate = useNavigate();
  const { storage, ai } = usage;
  const warning = storageWarning(usage);
  const openLibrary = (path: string) => { onClose?.(); navigate(path); };
  const parts = [['Files, including Trash', storage.document_bytes, 'fill-primary'], ['Images', storage.asset_bytes, 'fill-ring']] as const;
  const credits = ai.included ? `${ai.used_credits.toLocaleString('en-US')} of ${ai.limit_credits.toLocaleString('en-US')}` : '';
  return (
    <>
      {warning && (
        <Alert variant={warning.variant} icon={warning.variant === 'destructive' ? OctagonX : undefined}>
          <AlertText title={warning.title}>{warning.text}</AlertText>
          {usage.upgrade_url && <Button size="sm" nativeButton={false} render={<a href={usage.upgrade_url} target="_blank" rel="noopener noreferrer" />}>Upgrade plan<ExternalLink aria-hidden="true" /></Button>}
        </Alert>
      )}
      <Card title="Storage" note={storage.limit_bytes === null ? 'No limit' : shareUsed(storage.used_bytes, storage.limit_bytes, 'Full')}>
        <Amount>{storageText(storage)}</Amount>
        {storage.limit_bytes !== null && <Meter label="Storage used" valueText={storageText(storage)} parts={[storage.document_bytes, storage.asset_bytes]} limit={storage.limit_bytes} />}
        <ul className="grid gap-1">
          {parts.map(([name, bytes, color]) => (
            <li key={name} className="flex h-7 items-center gap-2.5"><svg aria-hidden="true" viewBox="0 0 10 10" className={`size-2.5 ${color}`}><rect width="10" height="10" rx="3" /></svg><span className="flex-1">{name}</span><span className="text-muted-foreground tabular-nums">{formatBytes(bytes)}</span></li>
          ))}
        </ul>
        <div className="-mx-4 -mb-4 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-muted/40 px-4 py-2">
          <span className={cn('min-w-0 flex-1 text-muted-foreground', storage.unused_count > 0 && 'max-sm:basis-full')}>{storage.unused_count > 0 && `${countOfImages(storage.unused_count, 'unused ')}${storage.unused_bytes > 0 ? `, ${formatBytes(storage.unused_bytes)}` : ''}`}</span>
          {storage.unused_count > 0 && <Button variant="outline" size="sm" onClick={() => openLibrary('/library?tab=unused')}>Clean up</Button>}
          <Button variant="ghost" size="sm" onClick={() => openLibrary('/library')}>Open Library</Button>
        </div>
      </Card>
      <Card title="AI credits" note={ai.included ? shareUsed(ai.used_credits, ai.limit_credits, 'None left') : undefined}>
        {ai.included && <><Amount>{credits}</Amount><Meter label="AI credits used" valueText={credits} parts={[ai.used_credits]} limit={ai.limit_credits} /></>}
        <p className="text-muted-foreground">{creditsText(usage)}</p>
      </Card>
    </>
  );
}
