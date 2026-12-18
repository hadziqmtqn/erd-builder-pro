import { Database, Plus, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ERDEmptyHintProps {
  onAddTable: () => void;
  onImportSQL?: () => void;
  onOpenDBML: () => void;
}

/** First step on an empty ERD canvas (ERD-007.3). It goes away by itself once the diagram has a table. */
export function ERDEmptyHint({ onAddTable, onImportSQL, onOpenDBML }: ERDEmptyHintProps) {
  return <div className="absolute inset-0 z-[5] flex items-center justify-center p-6 pointer-events-none">
    <div role="note" aria-label="Start your diagram" className="pointer-events-auto max-w-sm rounded-xl border bg-background/95 p-5 text-center shadow-lg backdrop-blur">
      <h2 className="text-sm font-semibold">Start with a table</h2>
      <p className="mt-1.5 text-xs text-muted-foreground">
        A table holds one kind of thing, such as customers or orders. Add one, give it a name and columns,
        then drag from a column to another table to link them.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button size="sm" onClick={onAddTable}><Plus /> Add table</Button>
        {onImportSQL && <Button size="sm" variant="outline" onClick={onImportSQL}><Upload /> Import SQL</Button>}
        <Button size="sm" variant="outline" onClick={onOpenDBML}><Database /> Write as text</Button>
      </div>
    </div>
  </div>;
}
