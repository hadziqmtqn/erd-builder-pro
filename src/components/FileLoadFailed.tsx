import { CloudOff, Database, FileQuestion, GitBranch, Image } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { FileLoadFailure } from '@/lib/file-load';

const ICONS = { diagram: Database, note: FileQuestion, drawing: Image, flowchart: GitBranch, 'DB Client': Database };
type FileKind = keyof typeof ICONS;

export function FileNotFound({ kind }: { kind: FileKind }) {
  const Icon = ICONS[kind];
  return (
    <div className="flex-1 flex flex-col items-center justify-center border rounded-xl bg-muted/10">
      <Icon className="w-12 h-12 text-muted-foreground/40 mb-4" />
      <p className="text-sm font-medium text-muted-foreground">{kind[0].toUpperCase() + kind.slice(1)} not found</p>
      <p className="text-xs text-muted-foreground/60 mt-1">This {kind} may have been deleted or is no longer available.</p>
    </div>
  );
}

/** Shown instead of the editor: an empty one would be saved over the file (BUG-202, BUG-204). */
export function FileLoadFailed({ kind, reason, onRetry }: { kind: FileKind; reason: FileLoadFailure['reason']; onRetry: () => void }) {
  if (reason === 'missing') return <FileNotFound kind={kind} />;
  return (
    <div role="alert" className="flex-1 flex flex-col items-center justify-center border rounded-xl bg-muted/10 px-6 text-center">
      <CloudOff className="w-12 h-12 text-muted-foreground/40 mb-4" aria-hidden="true" />
      <p className="text-sm font-medium text-foreground">Could not load this {kind}</p>
      <p className="text-xs text-muted-foreground mt-1">Your {kind} was not changed. Check your connection and try again.</p>
      <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>Try again</Button>
    </div>
  );
}
