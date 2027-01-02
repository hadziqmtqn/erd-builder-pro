import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import type { PaneFile } from '@/lib/file-panes';
import { knownFile } from '@/lib/known-files';

/** A quick answer needs no spinner: it would only flash. */
const SPINNER_DELAY_MS = 300;
const NOTE_LINES = ['92%', '97%', '88%', '54%', '95%', '90%', '71%'];

/** True once something takes longer than a quick answer. */
export function useIsSlow() {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), SPINNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return isSlow;
}

/** Shown on an empty canvas while its file loads, because its content has no shape to draw yet. */
export function OpeningFile({ name }: { name?: string | null }) {
  const isSlow = useIsSlow();
  return (
    <div aria-busy="true" className="file-canvas file-canvas-dots relative min-h-0 min-w-0 flex-1">
      <p role="status" className="absolute inset-x-6 top-[44%] flex items-center justify-center gap-2.5 text-sm text-muted-foreground">
        {isSlow && <><Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" /><span className="min-w-0 truncate">Opening {name || 'the file'}</span></>}
      </p>
    </div>
  );
}

/** A page whose code or content is still on its way, and whose shape is not known yet. */
export function PageLoading({ children = 'Loading' }: { children?: string }) {
  const isSlow = useIsSlow();
  return (
    <p role="status" className="flex min-h-40 flex-1 items-center justify-center gap-2.5 text-sm text-muted-foreground">
      {isSlow && <><Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />{children}</>}
    </p>
  );
}

/** The first lines of a note, while it loads: a page of text always has this shape. */
export function NoteSkeleton({ name }: { name?: string | null }) {
  const isSlow = useIsSlow();
  return (
    <div aria-busy="true" className="min-h-0 flex-1 overflow-hidden">
      <p role="status" className="sr-only">Opening {name || 'the note'}</p>
      {isSlow && <div aria-hidden="true" className="mx-auto grid max-w-3xl gap-3.5 px-6 py-16 md:px-10">
        <Skeleton className="mb-3 h-8 w-3/5" />
        {NOTE_LINES.map((width, index) => <Skeleton key={index} className="h-3.5" style={{ width }} />)}
      </div>}
    </div>
  );
}

/** For a file page whose code still loads: the name is there when a list already showed it. */
export function OpeningRoute({ type }: { type: PaneFile['type'] }) {
  const { id = '' } = useParams();
  const name = knownFile(type, id)?.title;
  return type === 'notes' ? <NoteSkeleton name={name} /> : <OpeningFile name={name} />;
}
