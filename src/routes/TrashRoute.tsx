import { useMemo, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { TrashEmpty, TrashFailed, TrashNoHit, TrashSkeleton } from '@/components/trash/TrashMessage';
import { TrashPhoneList } from '@/components/trash/TrashPhoneList';
import { DeleteForeverQuestion, RestoreProjectQuestion, type Asking, type Deleting } from '@/components/trash/TrashQuestions';
import { TrashTable } from '@/components/trash/TrashTable';
import { TrashSelectionBar, TrashToolbar } from '@/components/trash/TrashToolbar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/use-mobile';
import type { TeamsState } from '@/hooks/useTeams';
import { useTrash, type Restoring } from '@/hooks/useTrash';
import { countText, filtersIn, findInTrash, trashKey, type TrashFile, type TrashFilter, type TrashItem, type TrashRow } from '@/lib/trash';

const NOTHING: ReadonlySet<string> = new Set();

/** Everything in the Trash of the active workspace, files and Projects in one list (ERD-014.22). */
export function TrashRoute() {
  const navigate = useNavigate();
  const isPhone = useIsMobile();
  const { activeTeamId } = useOutletContext<TeamsState>();
  const { list, hasFailed, reload, restore, remove } = useTrash();
  const [search, setSearch] = useState('');
  const [chosenFilter, setFilter] = useState<TrashFilter>('all');
  const [picked, setPicked] = useState<ReadonlySet<string>>(NOTHING);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [asking, setAsking] = useState<Asking>({ items: [], projects: [], others: 0 });
  const [deleting, setDeleting] = useState<Deleting>({ items: [], isAll: false });
  const [question, setQuestion] = useState<'restore' | 'delete' | null>(null);

  const items = useMemo(() => list?.items ?? [], [list]);
  const filters = useMemo(() => filtersIn(items), [items]);
  // The last item of that type may be gone.
  const filter = filters.includes(chosenFilter) ? chosenFilter : 'all';
  const rows = useMemo(() => findInTrash(items, search, filter), [items, search, filter]);
  const own = items.filter(item => item.lock === null);
  const selectedItems = rows.flatMap(({ item }) => item.lock === null && picked.has(trashKey(item)) ? [item] : []);
  const selected = new Set(selectedItems.map(trashKey));
  const days = list?.retention_days ?? 0;

  const isOpen = (row: TrashRow) => folds[trashKey(row.item)] ?? row.isInside;
  const changeView = (change: () => void) => { change(); setPicked(NOTHING); setFolds({}); };
  const clear = () => changeView(() => { setSearch(''); setFilter('all'); });

  const ask = (next: Asking) => { setAsking(next); setQuestion('restore'); };
  const askToDelete = (next: TrashItem[], isAll = false) => { setDeleting({ items: next, isAll }); setQuestion('delete'); };
  const restoreAll = async (chosen: TrashItem[]) => {
    const chosenProjects = new Set(chosen.filter(({ type }) => type === 'project').map(({ id }) => String(id)));
    const waiting = chosen.filter(item => item.is_project_in_trash && !chosenProjects.has(String(item.project_id)));
    const projects = new Map(waiting.map(item => [String(item.project_id), item.project_name ?? 'General']));
    if (projects.size > 0) {
      const others = waiting.length === 1 ? othersIn(items, waiting[0]) : 0;
      return ask({ items: chosen, projects: [...projects.values()], others });
    }
    if (await restore(chosen)) setPicked(NOTHING);
  };
  const restoreFile = (file: TrashFile, project: TrashItem) => {
    const item: Restoring = { type: file.type, id: file.id, name: file.name, project_name: project.name };
    ask({ items: [item], projects: [project.name], others: othersIn(items, { ...file, project_id: project.id }) });
  };

  const listProps = {
    rows, isOpen, onToggle: (row: TrashRow) => setFolds(before => ({ ...before, [trashKey(row.item)]: !isOpen(row) })),
    onRestore: (item: TrashItem) => void restoreAll([item]), onRestoreFile: restoreFile, onDelete: (item: TrashItem) => askToDelete([item]),
  };
  const content = () => {
    if (hasFailed) return <TrashFailed onRetry={reload} />;
    if (!list) return <TrashSkeleton />;
    if (items.length === 0) return <TrashEmpty days={days} />;
    return <>
      <TrashToolbar search={search} onSearch={text => changeView(() => setSearch(text))} filter={filter} filters={filters} onFilter={next => changeView(() => setFilter(next))} />
      {rows.length === 0 ? <TrashNoHit onClear={clear} />
        : isPhone ? <TrashPhoneList {...listProps} />
          : <TrashTable {...listProps} isTeam={Boolean(activeTeamId)} hasEnd={days > 0} selected={selected} onSelect={setPicked} />}
    </>;
  };
  const empty = (
    <Button variant={isPhone ? 'ghost' : 'secondary'} className={isPhone ? 'h-11 px-3' : 'pointer-coarse:h-11'} disabled={own.length === 0} onClick={() => askToDelete(own, true)}>Empty Trash</Button>
  );
  const status = list && items.length > 0 ? countText(items.length, days) : '';

  return (
    <div className="relative -mx-3 -mt-1 -mb-3 flex min-h-0 flex-1 flex-col">
      {isPhone && (
        <header className="flex h-14 shrink-0 items-center gap-1 border-b bg-pane px-2">
          <Button variant="ghost" className="size-11 rounded-full" aria-label="Back to Dashboard" onClick={() => navigate('/')}><ArrowLeft aria-hidden="true" /></Button>
          <h1 className="min-w-0 flex-1 text-base font-medium">Trash</h1>{empty}
        </header>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto p-4 max-md:gap-3 max-md:pt-3 md:pb-18">
        {isPhone ? status && <p role="status" className="shrink-0 text-[13px] text-muted-foreground">{status}</p> : (
          <div className="flex shrink-0 items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-lg bg-muted"><Trash2 aria-hidden="true" className="size-5" /></span>
            <div className="min-w-0 flex-1">
              <h1 className="text-[28px] leading-8 font-semibold tracking-tight">Trash</h1>
              {status ? <p role="status" className="text-xs text-muted-foreground">{status}</p> : !list && !hasFailed && <Skeleton className="my-0.5 h-3 w-40" />}
            </div>
            {empty}
          </div>
        )}
        {content()}
      </div>
      {!isPhone && selectedItems.length > 0 && (
        <TrashSelectionBar count={selectedItems.length} onRestore={() => void restoreAll(selectedItems)} onDelete={() => askToDelete(selectedItems)} onClear={() => setPicked(NOTHING)} />
      )}
      <RestoreProjectQuestion isOpen={question === 'restore'} asking={asking} onClose={() => setQuestion(null)}
        onRestore={async ({ items: chosen, projects }) => { const isDone = await restore(chosen, projects); if (isDone) setPicked(NOTHING); return isDone; }} />
      <DeleteForeverQuestion isOpen={question === 'delete'} deleting={deleting} onClose={() => setQuestion(null)}
        onDelete={async ({ items: chosen, isAll }) => { const answer = await remove(chosen, isAll); if (answer === true) setPicked(NOTHING); return answer; }} />
    </div>
  );
}

/** How many other files of the Project stay in the Trash when this one brings it back. */
function othersIn(items: TrashItem[], { type, id, project_id }: Pick<TrashItem, 'type' | 'id' | 'project_id'>): number {
  const project = items.find(item => item.type === 'project' && String(item.id) === String(project_id));
  const inside = (project?.files ?? []).filter(file => trashKey(file) !== trashKey({ type, id })).length;
  return inside + items.filter(item => item.is_project_in_trash && String(item.project_id) === String(project_id) && trashKey(item) !== trashKey({ type, id })).length;
}
