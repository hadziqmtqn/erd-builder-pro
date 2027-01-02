import { useEffect, useRef } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { matchStart } from '../../../shared/name-match';
import type { SearchGroup, SearchItem } from '@/lib/search-groups';
import { cn } from '@/lib/utils';

/** The part of the name that was typed is bold and underlined, without a color, which here only means a file type. */
function FoundName({ name, query }: { name: string; query: string }) {
  const start = query ? matchStart(name, query) : -1;
  if (start < 0) return name;
  const end = start + query.length;
  return <>{name.slice(0, start)}<b className="font-bold underline decoration-foreground/30 decoration-2 underline-offset-3">{name.slice(start, end)}</b>{name.slice(end)}</>;
}

function SearchRow({ item, id, query, isSelected, isInView, onPoint, onOpen }: {
  item: SearchItem; id: string; query: string; isSelected: boolean;
  /** Scrolls it into view: only for the keys, because under the mouse the list must not move. */
  isInView: boolean; onPoint: () => void; onOpen: () => void;
}) {
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (isInView) row.current?.scrollIntoView({ block: 'nearest' }); }, [isInView]);
  const Icon = item.icon;
  return (
    <button ref={row} type="button" role="option" id={id} tabIndex={-1} aria-selected={isSelected} onPointerMove={onPoint} onClick={onOpen}
      className={cn('relative flex h-10 w-full scroll-mt-8 scroll-mb-2 cursor-pointer items-center gap-3 rounded-tile px-2.5 text-left outline-none aria-selected:bg-foreground/7 md:pointer-fine:pr-10.5 pointer-coarse:h-12',
        'max-md:grid max-md:h-14.5 max-md:grid-cols-[22px_minmax(0,1fr)] max-md:content-center max-md:gap-x-3.5 max-md:gap-y-px max-md:px-3 max-md:active:bg-muted pointer-coarse:max-md:h-14.5 max-md:aria-selected:not-active:bg-transparent')}>
      <Icon aria-hidden="true" className={cn('size-4.5 shrink-0 max-md:row-span-2 max-md:size-5.5 max-md:self-center', item.iconColor ?? 'text-muted-foreground')} />
      <span className="min-w-0 flex-auto truncate font-medium max-md:text-[15px]"><FoundName name={item.name} query={query} /></span>
      <span className="flex shrink-0 gap-3.5 text-[13px] text-muted-foreground max-md:min-w-0 max-md:justify-between">
        <span className="max-w-50 truncate">{item.detail}</span>
        {item.time && <span className="min-w-15.5 shrink-0 text-right tabular-nums">{item.time}</span>}
      </span>
      {isSelected && <Kbd aria-hidden="true" className="absolute top-2.5 right-2.75 bg-popover max-md:hidden pointer-coarse:hidden">↵</Kbd>}
    </button>
  );
}

/** The list under the field of Search. The field keeps the focus and says with `aria-activedescendant` which result is selected. */
export function SearchResults({ id, groups, query, selected, isByKey, optionId, onPoint, onOpen }: {
  id: string; groups: SearchGroup[]; query: string; selected: SearchItem | undefined; isByKey: boolean;
  optionId: (item: SearchItem) => string; onPoint: (item: SearchItem) => void; onOpen: (item: SearchItem) => void;
}) {
  return (
    <div id={id} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
      {groups.map(group => (
        <div key={group.title} role="group" aria-label={group.title}>
          <p aria-hidden="true" className="sticky top-0 z-1 truncate bg-popover px-2.5 pt-2.75 pb-1.25 text-xs font-semibold text-muted-foreground max-md:bg-background">{group.title}</p>
          {group.items.map(item => (
            <SearchRow key={item.key} item={item} id={optionId(item)} query={query} isSelected={item === selected} isInView={isByKey && item === selected}
              onPoint={() => onPoint(item)} onOpen={() => onOpen(item)} />
          ))}
        </div>
      ))}
    </div>
  );
}
