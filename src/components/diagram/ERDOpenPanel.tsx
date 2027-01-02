import { Table2 } from 'lucide-react';
import { Capsule, CapsuleButton } from '@/components/ui/capsule';

/** Opens the panel again after it was closed. */
export function ERDOpenPanel({ count, shortcut, onOpen }: { count: number; shortcut?: { label: string; ariaKeyShortcuts: string }; onOpen: () => void }) {
  return (
    <Capsule size="row" className="absolute top-3 left-3 z-10">
      <CapsuleButton size="row" onClick={onOpen} title={shortcut ? `Show the tables (${shortcut.label})` : 'Show the tables'} aria-keyshortcuts={shortcut?.ariaKeyShortcuts}>
        <Table2 />Tables <span className="text-muted-foreground tabular-nums">{count}</span>
      </CapsuleButton>
    </Capsule>
  );
}
