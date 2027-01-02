import { Columns3, DatabaseZap, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import type { FileColumn } from './columns';
import { ViewSwitch, type FilesView } from './ViewSwitch';

interface ProjectFilesToolbarProps {
  search: string;
  onSearch: (text: string) => void;
  view: FilesView;
  onView: (view: FilesView) => void;
  /** Null where there are no columns to choose, such as with cards. */
  columns: { all: readonly FileColumn[]; shown: readonly FileColumn[]; onToggle: (id: string) => void } | null;
  /** Only in an installed app. */
  onOpenConnections?: () => void;
}

export function ProjectFilesToolbar({ search, onSearch, view, onView, columns, onOpenConnections }: ProjectFilesToolbarProps) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2">
      <div className="relative min-w-0 flex-1 sm:max-w-64">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label="Search files" placeholder="Search files" value={search} onChange={event => onSearch(event.target.value)} className="rounded-full border-transparent bg-muted pl-9" />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {onOpenConnections && <Button variant="outline" aria-label="Database connections" className="max-sm:px-2.5" onClick={onOpenConnections}><DatabaseZap aria-hidden="true" /><span className="max-sm:hidden">Database connections</span></Button>}
        {columns && <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="rounded-full pointer-coarse:size-11" aria-label="Choose columns" title="Choose columns" />}><Columns3 className="size-4" /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Columns</DropdownMenuLabel>
              {columns.all.filter(column => column.hideable).map(column => (
                <DropdownMenuCheckboxItem key={column.id} checked={columns.shown.includes(column)} onCheckedChange={() => columns.onToggle(column.id)}>{column.label}</DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>}
        <ViewSwitch value={view} onChange={onView} />
      </div>
    </div>
  );
}
