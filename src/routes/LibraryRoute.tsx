import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Image as ImageIcon, ImageOff, Trash2 } from 'lucide-react';

import ConfirmModal from '@/components/ConfirmModal';
import { LibraryImageDialog } from '@/components/library/LibraryImageDialog';
import { LibraryCards, LibraryLines, LibrarySkeleton, LibraryTable } from '@/components/library/LibraryImages';
import { LibraryToolbar } from '@/components/library/LibraryToolbar';
import { FilesFailed } from '@/components/project-files/ProjectFilesMessage';
import { Meter } from '@/components/StorageMeter';
import { Alert, AlertText } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuth } from '@/hooks/useAuth';
import { useFilesView } from '@/hooks/useFilesView';
import { useLibrary } from '@/hooks/useLibrary';
import type { TeamsState } from '@/hooks/useTeams';
import { dayText, emptyText, LIBRARY_TABS, RESTORE_DAYS, restoreUntil, type LibraryItem, type LibrarySort, type LibraryTab } from '@/lib/library';
import { filePath } from '@/lib/listed-file';
import { formatBytes } from '@/lib/storage-size';
import { countOfImages, storageText, type StorageAmounts } from '@/lib/usage';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { NotFoundRoute } from './NotFoundRoute';

/** Only Cloud counts storage per workspace, so only Cloud has a Library. */
export function LibraryRoute() {
  const { user } = useAuth();
  return user?.isSso ? <Library /> : <NotFoundRoute />;
}

function StorageChip({ storage }: { storage: StorageAmounts }) {
  const { setIsSettingsOpen, setSettingsTab } = useWorkspace();
  return (
    <button type="button" onClick={() => { setSettingsTab('usage'); setIsSettingsOpen(true); }}
      className="flex h-8.5 cursor-pointer items-center gap-2.5 rounded-full px-3 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/55 max-sm:-ml-3 pointer-coarse:h-11">
      <span className="sr-only">Storage: </span>
      {storage.limit_bytes !== null && <Meter parts={[storage.document_bytes, storage.asset_bytes]} limit={storage.limit_bytes} className="w-28" />}
      <span>{storageText(storage)}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** The images that the active workspace added to its notes and drawings (CLD-010 Q15, ERD-014.11). */
function Library() {
  const navigate = useNavigate();
  const { activeTeam } = useOutletContext<TeamsState>();
  const [params, setParams] = useSearchParams();
  const isPhone = useIsMobile();
  const [view, setView] = useFilesView('library-view', 'cards');
  const tab = LIBRARY_TABS.find(({ value }) => value === params.get('tab'))?.value ?? 'all';
  const sort: LibrarySort = params.get('sort') === 'date' ? 'date' : 'size';
  const q = params.get('q') ?? '';
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const { data, items, isLoading, hasFailed, reload, remove, removeUnused, restore } = useLibrary({ tab, sort, q, page });
  const [openItem, setOpenItem] = useState<LibraryItem | null>(null);
  const [asksToClean, setAsksToClean] = useState(false);

  const change = (changes: Record<string, string | null>) => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, value] of Object.entries({ page: null, ...changes })) { if (value === null) next.delete(key); else next.set(key, value); }
    return next;
  }, { replace: true });

  const [search, setSearch] = useState(q);
  const sentSearch = useRef(q);
  // "Clean up" in Settings opens this page again without a search.
  useEffect(() => { if (q !== sentSearch.current) { sentSearch.current = q; setSearch(q); } }, [q]);
  useEffect(() => {
    const next = search.trim();
    if (next === sentSearch.current) return;
    const timer = window.setTimeout(() => { sentSearch.current = next; change({ q: next || null }); }, 300);
    return () => window.clearTimeout(timer);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  // The page buttons are below the images, and the next page starts at its top.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [data?.page]);

  const counts = data?.counts;
  const pageSize = data?.page_size ?? 50;
  const total = data?.total ?? 0;
  // The last image of the last page went away: the page before it is the last one now.
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const isPastEnd = !isLoading && !hasFailed && data?.page === page && items.length === 0 && total > 0;
  useEffect(() => { if (isPastEnd) change({ page: lastPage > 1 ? String(lastPage) : null }); }, [isPastEnd, lastPage]); // eslint-disable-line react-hooks/exhaustive-deps

  const isEmpty = counts !== undefined && !hasFailed && !isLoading && counts.all + counts.deleted === 0;
  const unused = counts?.unused ?? 0;
  const unusedSize = counts && counts.unused_bytes > 0 ? formatBytes(counts.unused_bytes) : null;

  const content = () => {
    if (hasFailed) return <FilesFailed what="images" onRetry={reload} />;
    if (isLoading || isPastEnd) return <LibrarySkeleton />;
    if (items.length === 0) return <p role="status" className="shrink-0 py-10 text-center text-sm text-muted-foreground">{emptyText(tab, q !== '')}</p>;
    const Images = view === 'cards' ? LibraryCards : isPhone ? LibraryLines : LibraryTable;
    return <Images items={items} marksUnused={tab === 'all'} onOpen={setOpenItem} onRestore={item => void restore(item)} />;
  };

  return (
    <div className="-mx-3 -mt-1 -mb-3 flex min-h-0 flex-1 flex-col">
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto p-4 max-md:px-3">
        <h1 className="sr-only">Library</h1>
        <div className="flex min-h-8.5 shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <p className="min-w-0 flex-1 basis-60 text-sm break-words text-muted-foreground">Images that {activeTeam?.name ?? 'you'} added to notes and drawings.</p>
          {data && <StorageChip storage={data.storage} />}
        </div>

        {isEmpty ? (
          <div className="grid flex-1 place-content-center justify-items-center gap-3 py-16 text-center">
            <span className="flex size-12 items-center justify-center rounded-lg bg-muted text-muted-foreground"><ImageIcon aria-hidden="true" className="size-6" /></span>
            <div className="grid gap-1">
              <p className="text-base font-medium">No images yet</p>
              <p className="max-w-sm text-sm text-muted-foreground">Images you add to a note or a drawing show up here, so you can see where they are used and how much space they take.</p>
            </div>
          </div>
        ) : <>
          <Tabs value={tab} onValueChange={value => change({ tab: value === 'all' ? null : String(value) })} className="-mx-3 shrink-0 overflow-x-auto overflow-y-hidden px-3">
            <div className="min-w-fit border-b border-border pb-1">
              <TabsList variant="line" aria-label="Show images">
                {LIBRARY_TABS.map(({ value, label }) => (
                  <TabsTrigger key={value} value={value} className="flex-none">
                    {label}{counts && !hasFailed && <span className="text-xs font-medium text-muted-foreground tabular-nums">{counts[value as LibraryTab].toLocaleString('en-US')}</span>}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </Tabs>

          {tab === 'unused' && !isLoading && !hasFailed && unused > 0 && (
            <Alert icon={ImageOff} className="shrink-0">
              <AlertText title={unusedSize ? `${countOfImages(unused, 'unused ')} ${unused === 1 ? 'takes' : 'take'} ${unusedSize}` : countOfImages(unused, 'unused ')}>
                No file shows {unused === 1 ? 'it' : 'them'} anymore. {unusedSize ? 'Deleting frees the space right away, and you' : 'You'} can restore {unused === 1 ? 'it' : 'them'} for {RESTORE_DAYS} days{unusedSize ? '' : ' after deleting'}.
              </AlertText>
              {data?.can_bulk_delete && <Button variant="outline" size="sm" className="text-destructive" onClick={() => setAsksToClean(true)}><Trash2 aria-hidden="true" />{unused === 1 ? 'Delete it' : `Delete all ${unused.toLocaleString('en-US')}`}</Button>}
            </Alert>
          )}
          {tab === 'deleted' && !isLoading && !hasFailed && (counts?.deleted ?? 0) > 0 && <p className="shrink-0 text-sm text-muted-foreground">Deleted images take no space. After the date shown, they are gone for good.</p>}

          <LibraryToolbar search={search} onSearch={setSearch} sort={sort} onSort={next => change({ sort: next === 'size' ? null : next })} view={view} onView={setView} />
          {content()}
          {items.length > 0 && total > pageSize && (
            <nav aria-label="Pages" className="flex shrink-0 items-center justify-between text-xs text-muted-foreground">
              <span className="tabular-nums">{((page - 1) * pageSize + 1).toLocaleString('en-US')} to {((page - 1) * pageSize + items.length).toLocaleString('en-US')} of {total.toLocaleString('en-US')}</span>
              <span className="flex gap-1 pointer-coarse:gap-4">
                <Button variant="outline" size="icon-sm" aria-label="Previous page" title="Previous page" disabled={page <= 1} onClick={() => change({ page: page > 2 ? String(page - 1) : null })}><ChevronLeft aria-hidden="true" /></Button>
                <Button variant="outline" size="icon-sm" aria-label="Next page" title="Next page" disabled={page >= lastPage} onClick={() => change({ page: String(page + 1) })}><ChevronRight aria-hidden="true" /></Button>
              </span>
            </nav>
          )}
        </>}
      </div>

      <LibraryImageDialog item={openItem} onClose={() => setOpenItem(null)} onOpenFile={file => navigate(filePath(file))}
        onDelete={item => { setOpenItem(null); void remove(item); }} />
      <ConfirmModal isOpen={asksToClean} icon={Trash2} title={`Delete ${countOfImages(unused, 'unused ')}?`} confirmText={unused === 1 ? 'Delete image' : 'Delete images'} runningText="Deleting…"
        message={`${unusedSize ? `This frees ${unusedSize} right away. ` : ''}You can restore ${unused === 1 ? 'it' : 'them'} from Deleted until ${dayText(restoreUntil(new Date()))}.`}
        onCancel={() => setAsksToClean(false)}
        onConfirm={async () => {
          if (!await removeUnused()) return false;
          setAsksToClean(false);
          change({ tab: null });
        }} />
    </div>
  );
}
