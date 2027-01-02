import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FileTypeTile } from '@/components/FileTypeIcon';
import { ListedFileContextMenu, ListedFileMenu } from '@/components/file-row/ListedFileMenu';
import { FILE_KIND } from '@/components/file-tabs/types';
import type { FileAction } from '@/hooks/useFileActions';
import { longFileTime } from '@/lib/file-time';
import { fileKey, type ListedFile } from '@/lib/listed-file';
import { cn } from '@/lib/utils';
import { calendarDate, type FileListProps, type ProjectFile } from './project-file';
import type { FileColumn, FileColumnId } from './columns';
import { TableRowsSkeleton } from './skeletons';

interface ProjectFilesTableProps extends FileListProps {
  columns: readonly FileColumn[];
  isLoading: boolean;
  actionsOf: (file: ListedFile) => FileAction[];
}

/** One share of a column never gets narrower than this; then the table scrolls sideways in its card. */
const SHARE_PX = 6;

export function ProjectFilesTable({ files, columns, isLoading, actionsOf, onOpen }: ProjectFilesTableProps) {
  const shares = columns.reduce((sum, column) => sum + column.share, 0);
  return (
    <div className="shrink-0 overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-border">
      <Table className="table-fixed" style={{ minWidth: shares * SHARE_PX }}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map(column => (
              <TableHead key={column.id} style={{ width: `${column.share / shares * 100}%` }} className="h-9 px-3 text-xs font-semibold text-muted-foreground first:pl-4.5">
                {column.id === 'actions' ? <span className="sr-only">{column.label}</span> : column.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody aria-busy={isLoading || undefined}>
          {isLoading ? <TableRowsSkeleton rows={8} columns={columns.length} /> : files.map(file => {
            const actions = actionsOf(file);
            return (
              <ListedFileContextMenu key={fileKey(file)} name={file.title} actions={actions} render={<TableRow className="h-12 cursor-pointer has-data-popup-open:bg-muted/50" onClick={() => onOpen(file)} />}>
                {columns.map(column => <Cell key={column.id} column={column.id} file={file} actions={actions} />)}
              </ListedFileContextMenu>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function Cell({ column, file, actions }: { column: FileColumnId; file: ProjectFile; actions: FileAction[] }) {
  // A click anywhere in the row opens the file; the button is there for the keyboard and for screen readers.
  if (column === 'name') return (
    <TableCell className="px-3 py-0 pl-4.5">
      <button type="button" title={file.title} className="flex max-w-full min-w-0 cursor-pointer items-center gap-3 rounded-lg text-left font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/55">
        <FileTypeTile type={file.type} className="size-7.5" /><span className="truncate">{file.title}</span>
      </button>
    </TableCell>
  );
  if (column === 'actions') return (
    <TableCell className="px-3 py-0 text-right" onClick={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
      <ListedFileMenu name={file.title} actions={actions} className="pointer-coarse:size-11" />
    </TableCell>
  );
  if (column === 'status') return <TableCell className="px-3 py-0"><Badge variant={file.isPublic ? 'success' : 'secondary'}>{file.isPublic ? 'Public' : 'Private'}</Badge></TableCell>;
  const isExpired = column === 'expires' && file.expiresAt && new Date(file.expiresAt) < new Date();
  const text = {
    type: FILE_KIND[file.type], creator: file.creator, updated: longFileTime(file.updatedAt), created: longFileTime(file.createdAt), expires: calendarDate(file.expiresAt),
  }[column];
  return <TableCell title={column === 'creator' ? text : undefined} className={cn('truncate px-3 py-0 text-muted-foreground', isExpired && 'font-medium text-destructive')}>{text || '—'}</TableCell>;
}
