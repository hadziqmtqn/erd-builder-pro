import { useEffect, type KeyboardEvent } from 'react';
import { Check, CircleCheck, Database, Loader2, Plus, Search } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import type { DatabaseOption } from '@/lib/database-options';
import { cn } from '@/lib/utils';

interface DatabasePickerProps {
  connectionName: string;
  /** No list and no search for a new name: the connection did not open. */
  isUnreachable: boolean;
  isListing: boolean;
  canCreate: boolean;
  query: string;
  options: DatabaseOption[];
  highlighted: number;
  pickedName: string | undefined;
  onSearch: (query: string) => void;
  onHighlight: (index: number) => void;
  onPick: (option: DatabaseOption) => void;
  /** A double click, or Enter on the one that is picked already. */
  onCreate: (option: DatabaseOption) => void;
}

const optionId = (index: number) => `database-option-${index}`;
const SKELETONS = ['w-24', 'w-32', 'w-28', 'w-36', 'w-24'];

/** The databases of a connection. The focus stays in the search field, the arrow keys move through the list. */
export function DatabasePicker({
  connectionName, isUnreachable, isListing, canCreate, query, options, highlighted, pickedName, onSearch, onHighlight, onPick, onCreate,
}: DatabasePickerProps) {
  useEffect(() => { document.getElementById(optionId(highlighted))?.scrollIntoView({ block: 'nearest' }); }, [highlighted]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (options.length) onHighlight((highlighted + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = options[highlighted];
      if (option) (option.name === pickedName ? onCreate : onPick)(option);
    }
  };

  const label = canCreate ? 'Search databases, or type a new name' : 'Search databases';
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4 pb-0">
      <label className="flex h-8.5 shrink-0 cursor-text items-center gap-2 rounded-full bg-muted px-3 focus-within:ring-3 focus-within:ring-ring/45 pointer-coarse:h-11">
        <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <input
          data-field="search" type="text" role="combobox" aria-expanded="true" aria-controls="database-list" aria-activedescendant={options.length ? optionId(highlighted) : undefined}
          aria-label={label} placeholder={canCreate ? 'Search, or type a new name' : 'Search'} autoComplete="off" spellCheck={false}
          value={query} onChange={event => onSearch(event.target.value)} onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm pointer-coarse:text-base"
        />
        <span role="status" className="flex shrink-0 items-center gap-1.5 text-xs">
          {isListing && <><Loader2 aria-hidden="true" className="size-3.5 animate-spin text-muted-foreground" />Connecting</>}
          {!isListing && !isUnreachable && <><CircleCheck aria-hidden="true" className="size-3.5 text-success" />Connected</>}
        </span>
      </label>
      <div id="database-list" role="listbox" aria-label={`Databases on ${connectionName}`} aria-busy={isListing} className="-mx-2 min-h-0 flex-1 overflow-auto px-2 pb-2">
        {options.map((option, index) => (
          <div key={`${option.section}:${option.name}`} role="presentation">
            {options[index - 1]?.section !== option.section && <div role="presentation" className="px-2.5 pt-1.5 pb-0.75 text-xs font-semibold text-muted-foreground">{option.section}</div>}
            <div
              id={optionId(index)} role="option" aria-selected={option.name === pickedName} title={option.name} onClick={() => onPick(option)} onDoubleClick={() => onCreate(option)}
              className={cn(
                'relative flex min-h-8.5 cursor-pointer items-center gap-2 rounded-lg py-1.25 pr-8.5 pl-2.5 select-none hover:bg-accent pointer-coarse:min-h-11 [&>svg]:size-4 [&>svg]:shrink-0',
                index === highlighted && 'bg-accent', option.name === pickedName && 'bg-secondary font-medium hover:bg-secondary',
              )}
            >
              {option.isNew ? <Plus aria-hidden="true" className="text-muted-foreground" /> : <Database aria-hidden="true" className="text-muted-foreground" />}
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.isAdded && <span className="shrink-0 text-xs font-normal text-muted-foreground">Already added</span>}
              {option.name === pickedName && <Check aria-hidden="true" className="absolute right-2.5 text-primary" />}
            </div>
          </div>
        ))}
        {isListing && SKELETONS.map((width, index) => (
          <div key={index} aria-hidden="true" className="flex h-9 items-center gap-2 px-2.5"><Skeleton className="size-4 rounded-sm" /><Skeleton className={cn('h-3.5', width)} /></div>
        ))}
        {!isListing && !isUnreachable && options.length === 0 && <p className="px-2.5 py-2 text-muted-foreground">{query.trim() ? 'No database has that name.' : 'There is no database yet. Type a name to create one.'}</p>}
      </div>
    </div>
  );
}
