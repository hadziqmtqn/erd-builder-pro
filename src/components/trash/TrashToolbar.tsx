import { RotateCcw, Search, Trash2, X } from 'lucide-react';
import { Capsule, CapsuleButton, CapsuleLine } from '@/components/ui/capsule';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { filterLabel, type TrashFilter } from '@/lib/trash';

export function TrashToolbar({ search, onSearch, filter, filters, onFilter }: {
  search: string; onSearch: (text: string) => void; filter: TrashFilter; filters: TrashFilter[]; onFilter: (filter: TrashFilter) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <div className="relative min-w-0 max-md:flex-1 md:w-64">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label="Search Trash" placeholder="Search Trash" maxLength={200} value={search} onChange={event => onSearch(event.target.value)} className="rounded-full border-transparent bg-muted pl-9 pointer-coarse:h-11" />
      </div>
      <Select value={filter} onValueChange={value => value && onFilter(value as TrashFilter)}>
        <SelectTrigger aria-label="Type" className="w-37 shrink-0 max-md:w-33 pointer-coarse:h-11"><SelectValue>{filterLabel(filter)}</SelectValue></SelectTrigger>
        <SelectContent>{filters.map(value => <SelectItem key={value} value={value}>{filterLabel(value)}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

/** Floats over the list while something is selected. */
export function TrashSelectionBar({ count, onRestore, onDelete, onClear }: { count: number; onRestore: () => void; onDelete: () => void; onClear: () => void }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-3">
      <Capsule role="toolbar" aria-label="Selected items">
        <span role="status" className="px-3 text-sm font-medium whitespace-nowrap tabular-nums">{count} selected</span>
        <CapsuleLine />
        <CapsuleButton onClick={onRestore}><RotateCcw aria-hidden="true" />Restore</CapsuleButton>
        <CapsuleButton className="text-destructive hover:text-destructive" onClick={onDelete}><Trash2 aria-hidden="true" />Delete forever</CapsuleButton>
        <CapsuleButton size="bar-icon" aria-label="Clear the selection" title="Clear the selection" onClick={onClear}><X aria-hidden="true" /></CapsuleButton>
      </Capsule>
    </div>
  );
}
