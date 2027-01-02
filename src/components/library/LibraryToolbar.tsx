import { Search } from 'lucide-react';
import { ViewSwitch, type FilesView } from '@/components/project-files/ViewSwitch';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LIBRARY_SORTS, type LibrarySort } from '@/lib/library';

interface LibraryToolbarProps {
  search: string;
  onSearch: (text: string) => void;
  sort: LibrarySort;
  onSort: (sort: LibrarySort) => void;
  view: FilesView;
  onView: (view: FilesView) => void;
}

export function LibraryToolbar({ search, onSearch, sort, onSort, view, onView }: LibraryToolbarProps) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-x-3 gap-y-2 max-sm:flex-wrap">
      <div className="relative min-w-0 max-sm:w-full sm:w-64">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label="Search images" placeholder="Search a file or person" maxLength={200} value={search} onChange={event => onSearch(event.target.value)} className="rounded-full border-transparent bg-muted pl-9" />
      </div>
      <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-between">
        <Select value={sort} onValueChange={value => value && onSort(value as LibrarySort)}>
          <SelectTrigger aria-label="Sort images" className="w-36"><SelectValue>{LIBRARY_SORTS[sort]}</SelectValue></SelectTrigger>
          <SelectContent>{Object.entries(LIBRARY_SORTS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
        </Select>
        <ViewSwitch value={view} onChange={onView} first="cards" />
      </div>
    </div>
  );
}
