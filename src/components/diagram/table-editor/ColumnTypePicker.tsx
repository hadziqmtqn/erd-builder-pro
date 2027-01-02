import { useMemo } from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { CheckIcon, ChevronsUpDown, Search } from 'lucide-react';
import { useFileSession } from '@/contexts/FileSessionContext';
import { sortColumnTypes, typeName } from '@/lib/column-type-names';
import { COLUMN_TYPES } from '@/lib/utils';

const TYPES = sortColumnTypes(COLUMN_TYPES);
const searchText = (type: string) => `${typeName(type)} ${type}`;

/** The type of a column: what it holds in words, with the name of the database beside it. */
export function ColumnTypePicker({ id, label, value, onValueChange }: { id?: string; label: string; value: string; onValueChange: (type: string) => void }) {
  const session = useFileSession();
  // An imported table can have a type that is not in the list.
  const types = useMemo(() => TYPES.includes(value) ? TYPES : [value, ...TYPES], [value]);
  return (
    <Combobox.Root items={types} value={value} autoHighlight itemToStringLabel={searchText} onValueChange={type => { if (type && type !== value) onValueChange(type); }}>
      <Combobox.Trigger
        id={id}
        aria-label={label}
        className="flex h-8.5 w-full min-w-0 items-center justify-between gap-1.75 rounded-lg border border-input bg-card pr-2.5 pl-3.25 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/45 pointer-coarse:h-11 pointer-coarse:text-base"
      >
        <span className="truncate">{typeName(value)}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Combobox.Trigger>
      <Combobox.Portal container={session?.host.current ?? undefined}>
        <Combobox.Positioner align="start" sideOffset={4} collisionBoundary={session?.host.current ?? undefined} className="isolate z-200 outline-none">
          <Combobox.Popup
            aria-label={label}
            className="flex max-h-[min(19.625rem,var(--available-height))] w-67 max-w-(--available-width) origin-(--transform-origin) flex-col overflow-hidden rounded-menu bg-popover text-popover-foreground shadow-float inset-shadow-highlight outline-none duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-97 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-97"
          >
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3.5 text-muted-foreground pointer-coarse:h-12">
              <Search className="size-4 shrink-0" aria-hidden="true" />
              <Combobox.Input placeholder="Search types" aria-label="Search types" className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground pointer-coarse:text-base" />
            </div>
            <Combobox.Empty><p className="px-3.5 py-3 text-sm text-muted-foreground">No types found.</p></Combobox.Empty>
            <Combobox.List className="min-h-0 flex-1 scroll-py-1.25 overflow-y-auto p-1.25 outline-none empty:hidden">
              {(type: string) => (
                <Combobox.Item
                  key={type}
                  value={type}
                  className="relative flex min-h-8.5 w-full cursor-default items-center gap-3 rounded-lg py-1.25 pr-8.5 pl-2.5 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground pointer-coarse:min-h-11"
                >
                  <span className="min-w-0 flex-1 truncate">{typeName(type)}</span>
                  <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">{type.toLowerCase()}</span>
                  <Combobox.ItemIndicator className="absolute right-2.5"><CheckIcon className="size-4" /></Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
