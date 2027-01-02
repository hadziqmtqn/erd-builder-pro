import { Skeleton } from '@/components/ui/skeleton';
import { TableCell, TableRow } from '@/components/ui/table';

const NAME_WIDTHS = ['w-28', 'w-36', 'w-32', 'w-44', 'w-28', 'w-40', 'w-32', 'w-44'];
const nameWidth = (row: number) => NAME_WIDTHS[row % NAME_WIDTHS.length];

/** The rows of the file table while it loads: a tile with a name, and a short value in the other columns. */
export function TableRowsSkeleton({ rows, columns }: { rows: number; columns: number }) {
  return Array.from({ length: rows }, (_, row) => (
    <TableRow key={row} aria-hidden="true" className="h-12 hover:bg-transparent">
      {Array.from({ length: columns }, (_, column) => (
        <TableCell key={column} className="px-3 py-0 first:pl-4.5">
          {column === 0
            ? <span className="flex items-center gap-3"><Skeleton className="size-7.5 shrink-0 rounded-lg" /><Skeleton className={`h-3 max-w-full rounded-full ${nameWidth(row)}`} /></span>
            : column < columns - 1 && <Skeleton className="h-3 w-16 max-w-full rounded-full" />}
        </TableCell>
      ))}
    </TableRow>
  ));
}

export function FileCardsSkeleton({ cards }: { cards: number }) {
  return Array.from({ length: cards }, (_, card) => (
    <li key={card} aria-hidden="true" className="rounded-xl bg-card shadow-card ring-1 ring-border">
      <div className="p-1.75 pb-0"><Skeleton className="h-32 rounded-tile" /></div>
      <div className="grid gap-2 px-3 py-4"><Skeleton className={`h-3 max-w-full rounded-full ${nameWidth(card)}`} /><Skeleton className="h-3 w-16 rounded-full" /></div>
    </li>
  ));
}

export function FileLinesSkeleton({ rows }: { rows: number }) {
  return Array.from({ length: rows }, (_, row) => (
    <li key={row} aria-hidden="true" className="flex h-15 items-center gap-3 px-3.5">
      <Skeleton className="size-4.5 shrink-0 rounded-sm" />
      <span className="grid flex-1 gap-2"><Skeleton className={`h-3 max-w-full rounded-full ${nameWidth(row)}`} /><Skeleton className="h-3 w-24 rounded-full" /></span>
    </li>
  ));
}
