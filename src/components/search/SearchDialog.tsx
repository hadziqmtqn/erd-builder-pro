import { useId, useRef, type ReactNode } from 'react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { ArrowLeft, Plus, Search, X } from 'lucide-react';
import { PageLoading } from '@/components/OpeningFile';
import { Alert, AlertText } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/kbd';
import { useSearchSelection } from '@/hooks/useSearchSelection';
import { SEARCH_FILTERS, type SearchFilter, type SearchGroup, type SearchItem } from '@/lib/search-groups';
import { shortcutLabel } from '@/lib/shortcuts';
import { SearchResults } from './SearchResults';

const LABEL = 'Search files, tables, and settings';
/** What the server takes. */
const MAX_LENGTH = 100;
const Hint = ({ keys, children }: { keys: string[]; children: ReactNode }) => (
  <span className="inline-flex items-center gap-1">{keys.map(key => <Kbd key={key} className="mr-0.5 h-4.5">{key}</Kbd>)}{children}</span>
);

interface SearchDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  filter: SearchFilter;
  onFilterChange: (filter: SearchFilter) => void;
  groups: SearchGroup[];
  isWaiting: boolean;
  hasFailed: boolean;
  onRetry: () => void;
  /** The name of the workspace whose files are searched. */
  workspaceName: string;
  /** Makes a note with this name. Left out where this is not possible. */
  onCreateNote?: (name: string) => void;
}

/** One box for files, tables, pages of Settings and new files. Everything in it works with the keyboard alone. */
export function SearchDialog({ isOpen, onOpenChange, query, onQueryChange, filter, onFilterChange, groups, isWaiting, hasFailed, onRetry, workspaceName, onCreateNote }: SearchDialogProps) {
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  // What was opened takes the focus, so it must not go back to where Search was opened.
  const hasRun = useRef(false);
  const close = (run?: () => void) => { hasRun.current = Boolean(run); onOpenChange(false); run?.(); };
  const text = query.trim();
  const items = groups.flatMap(group => group.items);
  const { selected, isByKey, onKeyDown, onPoint } = useSearchSelection({
    items, scope: `${filter}:${text}`, state: !isOpen || hasFailed ? 'off' : isWaiting ? 'waiting' : 'ready',
    onRun: (item, isBeside) => close(isBeside && item.openBeside ? item.openBeside : item.open),
  });
  const optionId = (item: SearchItem) => `${listId}-${item.key.replace(/[^\w-]/g, '_')}`;
  const noteName = text.slice(0, 40);

  return (
    <Dialog open={isOpen} onOpenChange={next => { hasRun.current = false; onOpenChange(next); }}>
      <DialogContent aria-label="Search" showCloseButton={false} initialFocus={input} finalFocus={() => !hasRun.current}
        className="top-[12vh] max-h-[min(560px,76vh)] max-w-155 translate-y-0 rounded-2xl sm:max-w-155 max-md:inset-0 max-md:max-h-none max-md:max-w-none max-md:translate-x-0 max-md:rounded-none max-md:bg-background max-md:shadow-none">
        <div className="flex h-14 shrink-0 items-center gap-3 pr-4 pl-4.5 max-md:gap-1 max-md:pr-1.5 max-md:pl-1 md:pointer-coarse:h-15">
          <DialogClose render={<Button variant="ghost" size="icon" aria-label="Close search" className="size-11 rounded-full md:hidden" />}><ArrowLeft /></DialogClose>
          <Search aria-hidden="true" className="size-5 shrink-0 text-muted-foreground max-md:hidden" />
          <input ref={input} role="combobox" aria-expanded={items.length > 0} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={selected && optionId(selected)}
            aria-label={LABEL} placeholder={LABEL} autoComplete="off" spellCheck={false} enterKeyHint="go" maxLength={MAX_LENGTH}
            value={query} onChange={event => onQueryChange(event.target.value)} onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
          {query && <Button variant="ghost" size="icon-sm" aria-label="Clear" title="Clear" className="text-muted-foreground" onClick={() => { onQueryChange(''); input.current?.focus(); }}><X /></Button>}
          <Kbd aria-hidden="true" className="max-md:hidden pointer-coarse:hidden">Esc</Kbd>
        </div>
        <RadioGroup aria-label="Show" value={filter} onValueChange={value => onFilterChange(value as SearchFilter)}
          className="scrollbar-hide flex shrink-0 gap-1 overflow-x-auto overflow-y-hidden border-b border-border px-3.5 pb-2.5 max-md:px-3 max-md:pt-0.5 max-md:pb-2">
          {SEARCH_FILTERS.map(({ value, label }) => (
            <Radio.Root key={value} value={value} nativeButton render={<button type="button" />}
              className="h-7 shrink-0 cursor-pointer rounded-full px-3 text-[13px] font-medium text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-checked:bg-secondary data-checked:text-foreground max-md:h-11 max-md:px-3.75 max-md:text-[15px] pointer-coarse:h-11 pointer-coarse:px-4 pointer-coarse:text-[15px]">{label}</Radio.Root>
          ))}
        </RadioGroup>
        <p role="status" className="sr-only">{isWaiting || hasFailed ? '' : items.length ? `${items.length} ${items.length === 1 ? 'result' : 'results'}` : 'No results'}</p>
        {hasFailed && (
          <Alert variant="destructive" className="m-3 mb-1 w-auto shrink-0">
            <AlertText title="Files and projects are missing">The server did not answer. Check your connection and try again.</AlertText>
            <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={onRetry}>Try again</Button>
          </Alert>
        )}
        {items.length > 0 && (
          <SearchResults id={listId} groups={groups} query={text} selected={selected} isByKey={isByKey} optionId={optionId} onPoint={onPoint} onOpen={item => close(item.open)} />
        )}
        {items.length === 0 && isWaiting && <PageLoading>Searching</PageLoading>}
        {items.length === 0 && !isWaiting && !hasFailed && (
          <div className="grid justify-items-center gap-1 px-8 pt-11 pb-12 text-center">
            <p className="font-medium wrap-anywhere">{text ? `Nothing is called “${text}”` : 'Nothing here yet'}</p>
            <p className="text-muted-foreground">Search looks at names in {workspaceName}, not at what is written inside a file.</p>
            {text && onCreateNote && (filter === 'all' || filter === 'notes') && (
              <Button variant="secondary" className="mt-2 max-w-full" onClick={() => close(() => onCreateNote(text))}><Plus /><span className="truncate">New note “{noteName}”</span></Button>
            )}
          </div>
        )}
        <div className="flex h-10 shrink-0 items-center gap-4.5 border-t border-border px-4.5 text-xs text-muted-foreground max-md:hidden pointer-coarse:hidden">
          {selected && <><Hint keys={['↑', '↓']}>Move</Hint><Hint keys={['↵']}>Open</Hint></>}
          {selected?.openBeside && <Hint keys={[shortcutLabel('⌘'), '↵']}>Open in split view</Hint>}
          <span className="ml-auto truncate">Names in {workspaceName}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
