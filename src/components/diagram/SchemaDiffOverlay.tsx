import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { useRightPanelInset } from '@/hooks/useRightPanelInset';
import { cn } from '@/lib/utils';
import type { DiffResult, SchemaDiffChange } from '@/lib/schema-diff';

interface SchemaDiffOverlayProps {
  diff: DiffResult;
  approvedIds: string[];
  showChecklist: boolean;
  label?: string;
  rejectLabel?: string;
  canMerge?: boolean;
  selectable?: boolean;
  checklistTitle?: string;
  onApprovedIdsChange: (ids: string[]) => void;
  onShowChecklistChange: (show: boolean) => void;
  onReject: () => void;
  onMerge: () => void;
}

function tableName(change: SchemaDiffChange) {
  if (change.kind === 'column') {
    const path = change.id.replace(/^column:/, '');
    return path.slice(0, path.lastIndexOf('.'));
  }
  if (change.kind === 'relation') return change.label.split('.')[0];
  return change.label;
}

function fieldName(change: SchemaDiffChange) {
  if (change.kind === 'column') return change.label.slice(change.label.lastIndexOf('.') + 1);
  if (change.kind === 'table') return 'Table definition';
  return change.label;
}

function changeType(change: SchemaDiffChange) {
  if (change.kind === 'table') return 'TABLE';
  if (change.kind === 'relation') return 'FK';
  const column = change.proposed ?? change.current;
  return column && 'is_pk' in column ? column.type : '—';
}

export function SchemaDiffOverlay({
  diff,
  approvedIds,
  showChecklist,
  label,
  rejectLabel = 'Reject All',
  canMerge = true,
  selectable = canMerge,
  checklistTitle = 'Select changes to merge:',
  onApprovedIdsChange,
  onShowChecklistChange,
  onReject,
  onMerge,
}: SchemaDiffOverlayProps) {
  const { ref, inset } = useRightPanelInset();
  const allIds = useMemo(() => diff.changes.map(change => change.id), [diff.changes]);
  const groupedChanges = useMemo(() => {
    const groups = new Map<string, SchemaDiffChange[]>();
    for (const change of diff.changes) {
      const table = tableName(change);
      groups.set(table, [...(groups.get(table) || []), change]);
    }
    return [...groups];
  }, [diff.changes]);
  const kindSummary = useMemo(() => ['table', 'column', 'relation'].map(kind => {
    const count = diff.changes.filter(change => change.kind === kind).length;
    return count ? `${count} ${kind}${count === 1 ? '' : 's'}` : null;
  }).filter(Boolean).join(' · '), [diff.changes]);
  const allSelected = approvedIds.length === allIds.length;

  return (
    <div ref={ref} data-pending-review data-bottom-bar style={{ right: inset }} className="pointer-events-none absolute left-0 bottom-4 z-50 max-h-[calc(100%-2rem)] flex flex-col items-center justify-center gap-2.5 px-3">
      {showChecklist && (
        <div className="pointer-events-auto flex min-h-0 w-[min(560px,100%)] flex-col rounded-2xl border bg-popover p-4 shadow-float">
          <div className="mb-3 flex shrink-0 items-center justify-between gap-3">
            <span className="text-xs font-bold uppercase text-muted-foreground">{checklistTitle}</span>
            {selectable && <Button
              variant="link"
              size="xs"
              onClick={() => onApprovedIdsChange(allSelected ? [] : allIds)}
            >
              {allSelected ? 'Unselect All' : 'Select All'}
            </Button>}
          </div>

          <div className="flex max-h-75 min-h-0 flex-col gap-3 overflow-y-auto pr-1 custom-scrollbar">
            {groupedChanges.map(([table, changes]) => (
              <section key={table} className="shrink-0 overflow-hidden rounded-lg border">
                <div className="flex items-center justify-between border-b bg-muted/50 px-3 py-2">
                  <span className="text-xs font-semibold">{table}</span>
                  <span className="text-xs text-muted-foreground">{changes.length} change{changes.length === 1 ? '' : 's'}</span>
                </div>
                <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(72px,auto)_auto] gap-3 border-b px-3 py-1.5 text-xs font-medium uppercase text-muted-foreground">
                  <span />
                  <span>Column</span>
                  <span>Type</span>
                  <span>Change</span>
                </div>
                <div className="divide-y divide-border">
                  {changes.map(change => {
                    const checked = approvedIds.includes(change.id);
                    return (
                      <label
                        key={change.id}
                        className={cn(
                          'grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_minmax(72px,auto)_auto] items-center gap-3 px-3 py-2.5 transition-colors',
                          checked ? 'bg-card text-foreground hover:bg-muted' : 'bg-muted/50 text-muted-foreground hover:bg-muted',
                        )}
                      >
                        {selectable ? <Checkbox
                          checked={checked}
                          onCheckedChange={() => onApprovedIdsChange(checked
                            ? approvedIds.filter(id => id !== change.id)
                            : [...approvedIds, change.id])}
                          className="border-border bg-transparent data-checked:border-success data-checked:bg-success"
                        /> : <span className="size-2 rounded-full bg-muted-foreground/50" />}
                        <span className="min-w-0 truncate text-sm font-medium">{fieldName(change)}</span>
                        <code className="truncate font-mono text-xs text-muted-foreground">{changeType(change)}</code>
                        <span className={cn(
                          'rounded-sm border px-1.5 py-0.5 text-xs font-semibold uppercase',
                          change.state === 'new' && 'border-success/30 bg-success/10 text-success',
                          change.state === 'deleted' && 'border-destructive/30 bg-destructive/10 text-destructive',
                          change.state === 'modified' && 'border-warning/30 bg-warning/10 text-warning',
                        )}>{change.state}</span>
                      </label>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      <div className="pointer-events-auto max-w-full shrink-0 rounded-2xl border bg-popover p-2.5 shadow-float">
        {/* Without room for one line, the buttons go to the next one. The line between both parts then falls outside the clipped box. */}
        <div className="-mx-1 flex flex-wrap items-center gap-x-[17px] gap-y-2 overflow-x-clip px-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2 px-1.5">
            {label && <>
              <span className="size-2 rounded-full bg-success" />
              <span className="max-w-52 truncate text-xs font-bold uppercase text-muted-foreground">{label}</span>
              <Separator orientation="vertical" className="mx-1 h-4" />
            </>}
            <div className="flex gap-2 text-xs font-bold">
              {diff.newCount > 0 && <span className="text-success">{diff.newCount} New</span>}
              {diff.modifiedCount > 0 && <span className="text-warning">{diff.modifiedCount} Mod</span>}
              {diff.deletedCount > 0 && <span className="text-destructive">{diff.deletedCount} Del</span>}
            </div>
            {kindSummary && <span className="text-xs text-muted-foreground">{kindSummary}</span>}
          </div>

          <div className="relative flex grow flex-wrap items-center gap-2 *:data-[slot=button]:grow">
            <Separator orientation="vertical" className="absolute top-1/2 -left-[9px] h-6 -translate-y-1/2" />
            <Button variant="outline" onClick={() => onShowChecklistChange(!showChecklist)}>Review Changes</Button>
            <Button variant="destructive" onClick={onReject}>{rejectLabel}</Button>
            {canMerge && <Button onClick={onMerge} disabled={approvedIds.length === 0}>Merge Selected</Button>}
          </div>
        </div>
      </div>
    </div>
  );
}
