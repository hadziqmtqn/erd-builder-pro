import { ChevronDown, Lock, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { dayText } from '@/lib/library';
import { deletedText, kindText, lockText, placeText, trashKey, type TrashFile, type TrashItem, type TrashRow } from '@/lib/trash';
import { cn } from '@/lib/utils';
import { TrashTile } from './TrashIcon';

export interface TrashListProps {
  rows: TrashRow[];
  isOpen: (row: TrashRow) => boolean;
  onToggle: (row: TrashRow) => void;
  onRestore: (item: TrashItem) => void;
  onRestoreFile: (file: TrashFile, project: TrashItem) => void;
  onDelete: (item: TrashItem) => void;
}

interface TrashTableProps extends TrashListProps {
  /** Who deleted it matters only where more people can. */
  isTeam: boolean;
  /** The server deletes items after some days. */
  hasEnd: boolean;
  selected: ReadonlySet<string>;
  onSelect: (keys: ReadonlySet<string>) => void;
}

const HEAD = 'h-9 px-3 text-xs font-semibold text-muted-foreground';
const CELL = 'px-3 py-0';
/** The square is small, and everything around it in its cell selects as well. */
const TICK = 'flex h-9 w-11 cursor-pointer items-center justify-center has-data-disabled:cursor-default';

function Locked({ item }: { item: Pick<TrashItem, 'lock' | 'deleted_by'> }) {
  const { label, title } = lockText(item);
  return <span title={title} className="inline-flex max-w-full items-center gap-1.5 text-[13px] text-muted-foreground"><Lock aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{label}</span><span className="sr-only">. {title}</span></span>;
}

export function TrashTable({ rows, isTeam, hasEnd, selected, onSelect, isOpen, onToggle, onRestore, onRestoreFile, onDelete }: TrashTableProps) {
  const own = rows.filter(({ item }) => item.lock === null).map(({ item }) => trashKey(item));
  const isAll = own.length > 0 && own.every(key => selected.has(key));
  const toggle = (key: string) => { const next = new Set(selected); if (!next.delete(key)) next.add(key); onSelect(next); };
  return (
    <div className="shrink-0 overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-border">
      <Table className="min-w-180 table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-9 w-11.5 p-0">
              <label className={TICK}><Checkbox aria-label="Select all" checked={isAll} indeterminate={!isAll && selected.size > 0} disabled={own.length === 0} onCheckedChange={() => onSelect(new Set(isAll ? [] : own))} /></label>
            </TableHead>
            <TableHead className={HEAD}>Name</TableHead>
            {isTeam && <TableHead className={cn(HEAD, 'w-[18%]')}>Deleted by</TableHead>}
            <TableHead className={cn(HEAD, 'w-[15%]')}>Deleted</TableHead>
            {hasEnd && <TableHead className={cn(HEAD, 'w-[16%]')}>Deleted forever on</TableHead>}
            <TableHead className={cn(HEAD, 'w-47.5')}><span className="sr-only">Actions</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.flatMap(row => {
            const { item } = row;
            const key = trashKey(item);
            const isOwn = item.lock === null;
            const isUnfolded = item.type === 'project' && isOpen(row);
            return [
              <TableRow key={key} data-state={selected.has(key) ? 'selected' : undefined} className="h-14.5 has-aria-expanded:bg-transparent pointer-coarse:h-16">
                <TableCell className="p-0">
                  {isOwn && <label className={cn(TICK, 'h-14 pointer-coarse:h-16')}><Checkbox aria-label={`Select ${item.name}`} checked={selected.has(key)} onCheckedChange={() => toggle(key)} /></label>}
                </TableCell>
                <TableCell className={CELL}>
                  <div className="flex min-w-0 items-center gap-3">
                    <TrashTile type={item.type} />
                    <div className="min-w-0">
                      <span className="block truncate font-medium" title={item.name}>{item.name}</span>
                      {item.type === 'project' && row.files.length > 0 ? (
                        <button type="button" aria-expanded={isUnfolded} aria-label={`${placeText(item)}, show the files`} onClick={() => onToggle(row)}
                          className="flex h-5 cursor-pointer items-center gap-1 rounded-md text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/55">
                          {placeText(item)}<ChevronDown aria-hidden="true" className={cn('size-3.5 transition-transform', isUnfolded && 'rotate-180')} />
                        </button>
                      ) : <span className="block truncate text-[13px] text-muted-foreground">{placeText(item)}</span>}
                    </div>
                  </div>
                </TableCell>
                {isTeam && <TableCell className={cn(CELL, 'truncate text-muted-foreground')}>{isOwn || item.lock !== 'creator' ? 'You' : item.deleted_by}</TableCell>}
                <TableCell className={cn(CELL, 'truncate text-muted-foreground')}>{deletedText(item.deleted_at)}</TableCell>
                {hasEnd && <TableCell className={cn(CELL, 'truncate text-muted-foreground')}>{item.deleted_forever_on && dayText(item.deleted_forever_on)}</TableCell>}
                <TableCell className={cn(CELL, 'text-right')}>
                  {isOwn ? <>
                    <Button variant="secondary" size="sm" aria-label={`Restore ${item.name}`} className="pointer-coarse:h-11" onClick={() => onRestore(item)}><RotateCcw aria-hidden="true" />Restore</Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete ${item.name} forever`} title="Delete forever" className="ml-1 text-muted-foreground hover:text-destructive pointer-coarse:size-11" onClick={() => onDelete(item)}><Trash2 aria-hidden="true" className="size-4" /></Button>
                  </> : <Locked item={item} />}
                </TableCell>
              </TableRow>,
              ...(isUnfolded ? row.files.map(file => (
                <TableRow key={`${key}/${trashKey(file)}`} className="h-13 bg-foreground/2 pointer-coarse:h-16">
                  <TableCell className="p-0" />
                  <TableCell className={CELL}>
                    <div className="flex min-w-0 items-center gap-3 pl-10.5">
                      <TrashTile type={file.type} />
                      <div className="min-w-0"><span className="block truncate font-medium" title={file.name}>{file.name}</span><span className="block truncate text-[13px] text-muted-foreground">{kindText(file)}</span></div>
                    </div>
                  </TableCell>
                  <TableCell colSpan={1 + Number(isTeam) + Number(hasEnd)} className="p-0" />
                  <TableCell className={cn(CELL, 'text-right')}>
                    {isOwn && file.lock === null && <Button variant="secondary" size="sm" aria-label={`Restore ${file.name}`} className="pointer-coarse:h-11" onClick={() => onRestoreFile(file, item)}><RotateCcw aria-hidden="true" />Restore</Button>}
                  </TableCell>
                </TableRow>
              )) : []),
            ];
          })}
        </TableBody>
      </Table>
    </div>
  );
}
