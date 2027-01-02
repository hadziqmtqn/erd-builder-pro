import { useState, type ReactNode } from 'react';
import { ChevronDown, RotateCcw, Trash2 } from 'lucide-react';
import { BottomSheet, BottomSheetItem } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { dayText } from '@/lib/library';
import { deletedText, kindText, lockText, placeText, trashKey, type TrashFile, type TrashItem } from '@/lib/trash';
import { cn } from '@/lib/utils';
import { TrashIcon } from './TrashIcon';
import type { TrashListProps } from './TrashTable';

interface Picked { item: TrashItem; file?: TrashFile }

/** The Trash on a phone: a tap on a row opens what can be done with it. */
export function TrashPhoneList({ rows, isOpen, onToggle, onRestore, onRestoreFile, onDelete }: TrashListProps) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const pick = (next: Picked) => { setPicked(next); setIsSheetOpen(true); };
  const run = (action: () => void) => () => { setIsSheetOpen(false); action(); };

  const line = (shown: TrashItem | TrashFile, sub: string, end: string, onClick: () => void, isFile = false): ReactNode => (
    <button type="button" aria-haspopup="dialog" onClick={onClick}
      className={cn('flex min-h-15 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3.5 py-2 text-left outline-none focus-visible:bg-muted active:bg-muted', isFile && 'pl-10.5')}>
      <TrashIcon type={shown.type} />
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{shown.name}</span><span className="block truncate text-[13px] text-muted-foreground">{sub}</span></span>
      {end && <span className="shrink-0 text-[13px] text-muted-foreground">{end}</span>}
    </button>
  );

  return <>
    <ul aria-label="Items in Trash" className="shrink-0 divide-y divide-border overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-border">
      {rows.flatMap(row => {
        const { item } = row;
        const isUnfolded = item.type === 'project' && isOpen(row);
        return [
          <li key={trashKey(item)} className="flex items-center">
            {line(item, placeText(item), deletedText(item.deleted_at), () => pick({ item }))}
            {item.type === 'project' && row.files.length > 0 && (
              <Button variant="ghost" size="icon" className="size-11 text-muted-foreground" aria-expanded={isUnfolded} aria-label={`Files in ${item.name}`} onClick={() => onToggle(row)}>
                <ChevronDown aria-hidden="true" className={cn('transition-transform', isUnfolded && 'rotate-180')} />
              </Button>
            )}
          </li>,
          ...(isUnfolded ? row.files.map(file => <li key={`${trashKey(item)}/${trashKey(file)}`} className="flex items-center">{line(file, kindText(file), '', () => pick({ item, file }), true)}</li>) : []),
        ];
      })}
    </ul>
    <BottomSheet open={isSheetOpen} onOpenChange={setIsSheetOpen} title={(picked?.file ?? picked?.item)?.name ?? 'Item'}>
      {picked && <PickedItem {...picked}
        onRestore={run(() => picked.file ? onRestoreFile(picked.file, picked.item) : onRestore(picked.item))} onDelete={run(() => onDelete(picked.item))} />}
    </BottomSheet>
  </>;
}

function PickedItem({ item, file, onRestore, onDelete }: Picked & { onRestore: () => void; onDelete: () => void }) {
  const shown = file ?? item;
  const isLocked = item.lock !== null || shown.lock !== null;
  const deleted = deletedText(item.deleted_at);
  const line = file ? kindText(file) : [placeText(item), deleted && `deleted ${deleted}`].filter(Boolean).join(', ');
  return <>
    <div className="flex items-center gap-3 px-3 pt-2 pb-3">
      <TrashIcon type={shown.type} />
      <div className="min-w-0 text-[13px] text-muted-foreground">
        <p className="text-sm font-medium wrap-anywhere text-foreground">{shown.name}</p>
        <p>{line}</p>
        {!file && item.deleted_forever_on && <p>Deleted forever on {dayText(item.deleted_forever_on)}</p>}
      </div>
    </div>
    {isLocked ? <p className="px-3 pb-3 text-sm text-muted-foreground">{lockText(item.lock ? item : { lock: shown.lock, deleted_by: item.deleted_by }).title}.</p> : <>
      <BottomSheetItem icon={RotateCcw} onClick={onRestore}>Restore</BottomSheetItem>
      {!file && <BottomSheetItem icon={Trash2} isDestructive onClick={onDelete}>Delete forever</BottomSheetItem>}
    </>}
  </>;
}
