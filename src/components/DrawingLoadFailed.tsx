import { CloudOff, Image } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function DrawingNotFound() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center border rounded-xl bg-muted/10">
      <Image className="w-12 h-12 text-muted-foreground/40 mb-4" />
      <p className="text-sm font-medium text-muted-foreground">Drawing not found</p>
      <p className="text-xs text-muted-foreground/60 mt-1">This drawing may have been deleted or is no longer available.</p>
    </div>
  );
}

/** Shown instead of the canvas: an empty one would be saved over the file (BUG-202). */
export function DrawingLoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex-1 flex flex-col items-center justify-center border rounded-xl bg-muted/10 px-6 text-center">
      <CloudOff className="w-12 h-12 text-muted-foreground/40 mb-4" aria-hidden="true" />
      <p className="text-sm font-medium text-foreground">Could not load this drawing</p>
      <p className="text-xs text-muted-foreground mt-1">Your drawing was not changed. Check your connection and try again.</p>
      <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>Try again</Button>
    </div>
  );
}
