import { memo } from 'react';
import { Sparkles, X } from 'lucide-react';

function extractTableCount(text: string): number | null {
  if (!text.startsWith('Tables:')) return null;
  return text.split('); ').length;
}

export const SelectionBar = memo(function SelectionBar({
  hasActiveSession,
  selectionText,
  onClear,
}: {
  hasActiveSession: boolean;
  selectionText: string | null;
  onClear: () => void;
}) {
  if (!hasActiveSession || !selectionText) return null;

  const count = extractTableCount(selectionText);

  return (
    <div className="shrink-0 border-t bg-pane px-4 py-3 text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="flex items-center gap-2">
          <Sparkles className="size-3" />
          <span className="font-semibold uppercase tracking-wider">Active Selection</span>
          {count !== null && (
            <span className="px-1.5 py-0.5 rounded-full bg-primary/10 text-xs font-bold text-primary">
              {count} {count === 1 ? 'table' : 'tables'}
            </span>
          )}
        </div>
        <button
          aria-label="Clear selection"
          onClick={onClear}
          className="-my-1.5 -mr-1.5 size-7 flex items-center justify-center rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
          title="Clear selection"
        >
          <X className="size-3" />
        </button>
      </div>
      <p className="italic line-clamp-2">"{selectionText}"</p>
    </div>
  );
});
