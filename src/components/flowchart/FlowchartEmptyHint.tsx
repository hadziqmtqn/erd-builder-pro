import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** First step on an empty flowchart (ERD-007.6). It goes away by itself once the flowchart has a symbol. */
export function FlowchartEmptyHint({ onAddSymbol }: { onAddSymbol: () => void }) {
  return <div className="absolute inset-0 z-[5] flex items-center justify-center p-6 pointer-events-none">
    <div role="note" aria-label="Start your flowchart" className="pointer-events-auto max-w-sm rounded-xl border bg-background/95 p-5 text-center shadow-lg backdrop-blur">
      <h2 className="text-sm font-semibold">Start with a symbol</h2>
      <p className="mt-1.5 text-xs text-muted-foreground">
        A flowchart shows steps in order. Add a Start symbol, then the steps and decisions,
        and drag from one symbol to the next to connect them.
      </p>
      <div className="mt-4 flex justify-center">
        <Button size="sm" onClick={onAddSymbol}><Plus /> Add symbol</Button>
      </div>
    </div>
  </div>;
}
