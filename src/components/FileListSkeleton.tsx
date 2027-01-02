import { Skeleton } from '@/components/ui/skeleton';
import { TableCell, TableRow } from '@/components/ui/table';

const NAME_WIDTHS = ['w-28', 'w-36', 'w-32', 'w-44', 'w-28', 'w-40', 'w-32', 'w-44'];

/** The rows of a file table while it loads for the first time: an icon with a name, and a short value in the other columns. */
export function FileRowsSkeleton({ rows, columns }: { rows: number; columns: number }) {
  return Array.from({ length: rows }, (_, row) => (
    <TableRow key={row} aria-hidden="true" className="hover:bg-transparent">
      {Array.from({ length: columns }, (_, column) => (
        <TableCell key={column} className="h-11">
          {column === 0
            ? <span className="flex items-center gap-2.5"><Skeleton className="size-4 shrink-0 rounded-sm" /><Skeleton className={`h-3 max-w-full rounded-full ${NAME_WIDTHS[row % NAME_WIDTHS.length]}`} /></span>
            : <Skeleton className="h-3 w-16 max-w-full rounded-full" />}
        </TableCell>
      ))}
    </TableRow>
  ));
}

/** A list of names, such as the Projects in the sidebar. */
export function NameListSkeleton({ rows }: { rows: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex h-8.5 items-center gap-2.5 px-2.5 pointer-coarse:h-11"><Skeleton className="size-4 shrink-0 rounded-sm" /><Skeleton className={`h-3 max-w-full rounded-full ${NAME_WIDTHS[row % NAME_WIDTHS.length]}`} /></div>
      ))}
    </div>
  );
}
