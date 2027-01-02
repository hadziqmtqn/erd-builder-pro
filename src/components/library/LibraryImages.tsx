import type { ReactNode } from 'react';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { useIsSlow } from '@/components/OpeningFile';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { addedBy, addedTo, alsoIn, dayText, imageName, typeOfImage, untilText, type LibraryItem } from '@/lib/library';
import { formatBytes } from '@/lib/storage-size';
import { cn } from '@/lib/utils';
import { LibraryPicture } from './LibraryPicture';

export interface LibraryImagesProps {
  items: LibraryItem[];
  /** On the tab All an unused image has to be told from the others. */
  marksUnused: boolean;
  onOpen: (item: LibraryItem) => void;
  onRestore: (item: LibraryItem) => void;
}

const CARD = 'rounded-xl bg-card shadow-card ring-1 ring-border';
const describe = (item: LibraryItem) => `${item.files.length ? `Image in ${item.files[0].title}` : `Image added to ${addedTo(item)}`}, ${formatBytes(item.bytes)}`;

function Name({ item }: { item: LibraryItem }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <FileTypeIcon type={typeOfImage(item)} />
      <span className="truncate font-medium" title={imageName(item)}>{imageName(item)}</span>
      {item.files.length > 1 && <span className="shrink-0 text-xs text-muted-foreground" title={alsoIn(item)}>+{item.files.length - 1}</span>}
    </span>
  );
}

/** A deleted image cannot be opened, only restored. */
function OpenArea({ item, onOpen, className, children }: { item: LibraryItem; onOpen: (item: LibraryItem) => void; className: string; children: ReactNode }) {
  if (item.status === 'deleted') return <div className={className}>{children}</div>;
  return <button type="button" aria-label={describe(item)} onClick={() => onOpen(item)} className={cn('cursor-pointer outline-none focus-visible:ring-3 focus-visible:ring-ring/55', className)}>{children}</button>;
}

function Restore({ item, onRestore, className }: { item: LibraryItem; onRestore: (item: LibraryItem) => void; className?: string }) {
  return item.can_restore && <Button variant="outline" size="sm" aria-label={`Restore: ${describe(item)}`} className={className} onClick={() => onRestore(item)}>Restore</Button>;
}

const GRID = 'grid shrink-0 grid-cols-[repeat(auto-fill,minmax(208px,1fr))] gap-4';

export function LibraryCards({ items, marksUnused, onOpen, onRestore }: LibraryImagesProps) {
  return (
    <ul aria-label="Images" className={GRID}>
      {items.map(item => (
        <li key={item.key} className={cn('relative min-w-0', CARD)}>
          <OpenArea item={item} onOpen={onOpen} className="block w-full rounded-xl text-left transition-shadow">
            <span className="block p-1.75 pb-0">
              <span className="relative block aspect-[8/5] overflow-hidden rounded-tile bg-muted">
                <LibraryPicture item={item} />
                {marksUnused && item.status === 'unused' && <Badge className="absolute top-2 left-2 bg-card text-foreground">Unused</Badge>}
              </span>
            </span>
            <span className="grid gap-1 border-t border-border p-3 text-sm">
              <Name item={item} />
              <span className="flex h-5 items-center gap-3 text-xs text-muted-foreground"><span>{formatBytes(item.bytes)}</span>{item.status === 'deleted' && <span>{untilText(item)}</span>}</span>
            </span>
          </OpenArea>
          <Restore item={item} onRestore={onRestore} className="absolute right-2 bottom-2" />
        </li>
      ))}
    </ul>
  );
}

/** A deleted image has its date and Restore in the column Status, which then needs more room. */
const columnsFor = (isDeleted: boolean) => [['File', isDeleted ? 'w-[30%]' : 'w-[38%]'], ['Status', isDeleted ? 'w-[24%]' : 'w-[16%]'], ['Size', 'w-[12%]'], ['Added by', 'w-[20%]'], ['Added on', 'w-[14%]']] as const;
const Mini = ({ item }: { item: LibraryItem }) => <span className="block h-10 w-16 shrink-0 overflow-hidden rounded-sm bg-muted"><LibraryPicture item={item} /></span>;

export function LibraryTable({ items, onOpen, onRestore }: LibraryImagesProps) {
  return (
    <div className={cn('shrink-0 overflow-hidden', CARD)}>
      <Table className="min-w-180 table-fixed">
        <TableHeader>
          <TableRow className="hover:bg-transparent">{columnsFor(items[0]?.status === 'deleted').map(([label, width]) => <TableHead key={label} className={cn('h-9 px-3 text-xs font-semibold text-muted-foreground first:pl-4.5', width)}>{label}</TableHead>)}</TableRow>
        </TableHeader>
        <TableBody>
          {items.map(item => (
            <TableRow key={item.key} className="h-12">
              <TableCell className="px-3 py-1 pl-4.5"><OpenArea item={item} onOpen={onOpen} className="flex w-full min-w-0 items-center gap-3 rounded-lg text-left"><Mini item={item} /><Name item={item} /></OpenArea></TableCell>
              <TableCell className="px-3 py-0">
                {item.status === 'in_use' && <span className="text-muted-foreground">In use</span>}
                {item.status === 'unused' && <Badge variant="secondary">Unused</Badge>}
                {item.status === 'deleted' && <span className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{untilText(item)}</span><Restore item={item} onRestore={onRestore} /></span>}
              </TableCell>
              <TableCell className="px-3 py-0 text-muted-foreground tabular-nums">{formatBytes(item.bytes)}</TableCell>
              <TableCell title={addedBy(item)} className="truncate px-3 py-0 text-muted-foreground">{addedBy(item)}</TableCell>
              <TableCell className="px-3 py-0 text-muted-foreground">{dayText(item.created_at)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** The list on a phone, which has no room for the columns. */
export function LibraryLines({ items, onOpen, onRestore }: LibraryImagesProps) {
  return (
    <ul aria-label="Images" className={cn('shrink-0 divide-y divide-border overflow-hidden', CARD)}>
      {items.map(item => (
        <li key={item.key} className="flex items-center gap-2 pr-3">
          <OpenArea item={item} onOpen={onOpen} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left text-sm focus-visible:ring-inset">
            <Mini item={item} />
            <span className="grid min-w-0 flex-1 gap-0.5"><Name item={item} /><span className="truncate text-[13px] text-muted-foreground">{formatBytes(item.bytes)} · {item.status === 'deleted' ? untilText(item) : item.status === 'unused' ? 'Unused' : 'In use'}</span></span>
          </OpenArea>
          <Restore item={item} onRestore={onRestore} />
        </li>
      ))}
    </ul>
  );
}

const WIDTHS = ['w-28', 'w-32', 'w-24', 'w-36', 'w-28', 'w-32', 'w-24', 'w-32'];

export function LibrarySkeleton() {
  const isSlow = useIsSlow();
  return (
    <>
      <p role="status" className="sr-only">Loading the images</p>
      {isSlow && <div aria-hidden="true" className={GRID}>
        {WIDTHS.map((width, index) => (
          <div key={index} className={CARD}>
            <div className="p-1.75 pb-0"><Skeleton className="aspect-[8/5] rounded-tile" /></div>
            <div className="grid gap-2 border-t border-border p-3"><div className="flex h-5 items-center gap-2"><Skeleton className="size-4 rounded-sm" /><Skeleton className={cn('h-3.5 max-w-full', width)} /></div><Skeleton className="h-3 w-14" /></div>
          </div>
        ))}
      </div>}
    </>
  );
}
