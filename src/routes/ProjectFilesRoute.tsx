import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, Loader2, Lock, Plus } from 'lucide-react';

import { DBConnectPanel } from '@/components/db-connect/DBConnectPanel';
import { NewFileMenu } from '@/components/file-tabs/NewFileMenu';
import { NEW_FILE_NAME, type NewFileType } from '@/components/file-tabs/types';
import { EditFileDialog } from '@/components/modals/EditFileDialog';
import { fileColumns } from '@/components/project-files/columns';
import { FILES_OF_TYPE, toProjectFile } from '@/components/project-files/project-file';
import { ProjectFileCards } from '@/components/project-files/ProjectFileCards';
import { ProjectFileLines } from '@/components/project-files/ProjectFileLines';
import { FilesFailed, NoFiles, NoFilesFound } from '@/components/project-files/ProjectFilesMessage';
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, ProjectFilesPagination } from '@/components/project-files/ProjectFilesPagination';
import { ProjectFilesTable } from '@/components/project-files/ProjectFilesTable';
import { ProjectFilesToolbar } from '@/components/project-files/ProjectFilesToolbar';
import { ProjectHeader } from '@/components/project-files/ProjectHeader';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useIsMobile } from '@/hooks/use-mobile';
import { useAuth } from '@/hooks/useAuth';
import { useColumnVisibility } from '@/hooks/useColumnVisibility';
import { useFilesView } from '@/hooks/useFilesView';
import { isLimitedCreator, useListedFileActions } from '@/hooks/useListedFileActions';
import { useProjectFilePage } from '@/hooks/useProjectFilePage';
import { isInstalledApp } from '@/lib/api';
import { useFileEdits } from '@/lib/file-edits';
import { FILE_TYPES, UNASSIGNED_PROJECT, openCloudPricing, type FileTypeKey } from '@/lib/file-types';
import { rememberFiles } from '@/lib/known-files';
import { FILE_GROUP, filePath, type ListedFile } from '@/lib/listed-file';
import { countOf, useProjectCounts } from '@/lib/project-counts';
import { useTrashVersion } from '@/lib/trashed-files';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/providers/WorkspaceProvider';

/** A Project's files, the latest change first: a table or cards, type tabs with counts, and server pagination (COL-008, ERD-014.5). */
export function ProjectFilesRoute() {
  const { projectKey = '' } = useParams<{ projectKey: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, isGuest } = useAuth();
  const {
    projects, isProjectsLoading, isOnline, setBreadcrumbLabel,
    handleSidebarNoteCreate, handleSidebarDiagramCreate, handleSidebarFlowchartCreate, handleSidebarDrawingCreate,
  } = useWorkspace();
  const isPhone = useIsMobile();
  const [view, setView] = useFilesView();
  const trashVersion = useTrashVersion();
  const fileEdits = useFileEdits();
  const projectCounts = useProjectCounts();

  const isUnassigned = projectKey === UNASSIGNED_PROJECT;
  const project = isUnassigned ? null : projects.find((item: any) => item.uid === projectKey || String(item.id) === projectKey) ?? null;
  const projectId = isUnassigned ? 'null' : project ? String(project.id) : null;
  const role = project?.access_role ?? project?.accessRole;
  const isTeam = !isGuest && (project?.team_id ?? project?.teamId) != null;
  const columns = fileColumns(isTeam);
  const { toggle, visible } = useColumnVisibility('project-files-columns', columns);
  const shownColumns = columns.filter(column => !column.hideable || (visible[column.id] ?? column.defaultVisible));

  const types = FILE_TYPES.filter(type => type.value !== 'db-client' || isInstalledApp());
  const typeParam = searchParams.get('type');
  const type = types.some(item => item.value === typeParam) ? typeParam as FileTypeKey : 'all';
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const perPage = PAGE_SIZES.includes(Number(searchParams.get('per_page'))) ? Number(searchParams.get('per_page')) : DEFAULT_PAGE_SIZE;
  const q = searchParams.get('q') ?? '';

  const [search, setSearch] = useState(q);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<ListedFile | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isDbPanelOpen, setIsDbPanelOpen] = useState(false);
  const actionsOf = useListedFileActions(setEditing);

  const { data, total, counts, locked, isFirstLoad, hasFailed } = useProjectFilePage({ projectId, type, page, perPage, q }, `${attempt}:${trashVersion}:${fileEdits}`);
  // The last file of the last page went away: the page before it is the last one now.
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const isPastEnd = !isFirstLoad && data.length === 0 && total > 0 && page > lastPage;
  const projectName = isUnassigned ? 'Unassigned' : project?.name ?? null;
  const files = useMemo(() => data.map(row => toProjectFile(row, { userId: user?.id, projectName: isUnassigned ? null : projectName })), [data, user?.id, isUnassigned, projectName]);

  const updateParams = (changes: Record<string, string | null>) => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key); else next.set(key, value);
      }
      return next;
    }, { replace: true });
  };

  useEffect(() => { if (isPastEnd) updateParams({ page: lastPage > 1 ? String(lastPage) : null }); }, [isPastEnd, lastPage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSearch(q); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Browser tab title: "<project name> | ERD Builder Pro".
  useEffect(() => {
    setBreadcrumbLabel(projectName);
    return () => setBreadcrumbLabel(null);
  }, [projectName, setBreadcrumbLabel]);
  useEffect(() => {
    if (search === q) return;
    const timer = window.setTimeout(() => updateParams({ q: search.trim() || null, page: null }), 300);
    return () => window.clearTimeout(timer);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps
  // The name of a file shows at once when it opens from here (ERD-014.2).
  useEffect(() => { for (const row of data) if (row.type !== 'db-client') rememberFiles(row.type, [row as { uid?: string }]); }, [data]);

  if (!isUnassigned && !project && !isProjectsLoading) {
    return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Project not found.</div>;
  }

  const create = async (fileType: NewFileType) => {
    if (isCreating || !projectId) return;
    setIsCreating(true);
    const createFile = { notes: handleSidebarNoteCreate, erd: handleSidebarDiagramCreate, flowchart: handleSidebarFlowchartCreate, drawings: handleSidebarDrawingCreate }[fileType];
    try { await createFile(NEW_FILE_NAME[fileType], projectId); } finally { setIsCreating(false); }
  };
  const newFileMenu = (trigger: ReactElement) =>
    <NewFileMenu projectName={projectName ?? 'this project'} isCreating={isCreating} locked={locked} onCreate={fileType => void create(fileType)} trigger={trigger} />;
  // The server refuses a new file from a Viewer, and from a creator that a Manager limited (BUG-056).
  const isLimited = isLimitedCreator(project, user?.id, isGuest);
  const canAdd = !isUnassigned && project !== null && role !== 'viewer' && !isLimited;
  const newFileButton = (className: string) => newFileMenu(
    <Button size="lg" disabled={!isOnline} className={cn('text-sm', className)}>
      {isCreating ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}New file<ChevronDown className="size-4" aria-hidden="true" />
    </Button>);

  const allTotal = types.reduce((sum, item) => sum + counts[item.value], 0);
  const tabs = [
    { value: 'all', label: 'All', count: allTotal, isLocked: false },
    ...types.map(item => ({ value: item.value, label: FILE_GROUP[item.value], count: counts[item.value], isLocked: locked.includes(item.value) })),
  ];
  const isTypeLocked = type !== 'all' && locked.includes(type);
  const ssoPortalUrl = user?.isSso ? (user.ssoPortalUrl ?? user.sso_portal_url) : null;
  const openConnections = isInstalledApp() && !isUnassigned ? () => setIsDbPanelOpen(true) : undefined;
  const list = { files, isLoading: isFirstLoad || isPastEnd, actionsOf, onOpen: (file: ListedFile) => navigate(filePath(file)) };

  const emptyAction = () => {
    if (type === 'db-client') return openConnections && <Button onClick={openConnections}>Database connections</Button>;
    if (!canAdd) return null;
    return type === 'all' ? newFileMenu(<Button disabled={!isOnline}><Plus aria-hidden="true" />New file</Button>)
      : <Button disabled={!isOnline || isCreating} onClick={() => void create(type)}><Plus aria-hidden="true" />New {FILES_OF_TYPE[type].one}</Button>;
  };
  const content = () => {
    if (hasFailed) return <FilesFailed onRetry={() => setAttempt(count => count + 1)} />;
    if (!isFirstLoad && files.length === 0) {
      if (q) return <NoFilesFound />;
      if (total === 0) return <NoFiles title={`No ${FILES_OF_TYPE[type].many} ${isUnassigned ? 'without a project' : 'in this project yet'}`} action={emptyAction()} />;
    }
    if (view === 'cards') return <ProjectFileCards {...list} />;
    return isPhone ? <ProjectFileLines {...list} /> : <ProjectFilesTable {...list} columns={shownColumns} />;
  };

  return (
    <div className="-mx-3 -mt-1 -mb-3 flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto p-4 max-md:px-3 max-md:pb-24">
        <ProjectHeader name={projectName} isUnassigned={isUnassigned} count={projectId ? countOf(projectCounts, projectId) : null}
          role={isTeam && (role === 'viewer' || role === 'commenter') ? role : null} isLimitedCreator={isLimited}
          action={canAdd && !isPhone && newFileButton('shrink-0')} />

        <Tabs value={type} onValueChange={value => updateParams({ type: value === 'all' ? null : String(value), page: null })} className="-mx-3 shrink-0 overflow-x-auto overflow-y-hidden px-3">
          <TabsList variant="line" aria-label="File types">
            {tabs.map(tab => (
              <TabsTrigger key={tab.value} value={tab.value} className="flex-none">
                {tab.label}
                {tab.isLocked ? <Lock className="size-3.5" aria-label="Not in your plan" />
                  : !isFirstLoad && !hasFailed && <span className="text-xs font-medium text-muted-foreground tabular-nums">{tab.count}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {isTypeLocked ? (
          <NoFiles title={`${FILE_GROUP[type]} ${type === 'erd' ? 'needs' : 'need'} a paid Cloud plan`}
            action={ssoPortalUrl && <Button onClick={() => openCloudPricing(ssoPortalUrl)}>View Cloud plans<ArrowUpRight aria-hidden="true" /></Button>}>
            Files of this type stay saved and come back after an upgrade.
          </NoFiles>
        ) : <>
          <ProjectFilesToolbar search={search} onSearch={setSearch} view={view} onView={setView} onOpenConnections={openConnections}
            columns={view === 'list' && !isPhone ? { all: columns, shown: shownColumns, onToggle: id => toggle(id) } : null} />
          {isFirstLoad && <p role="status" className="sr-only">Loading the files</p>}
          {content()}
          {!isFirstLoad && !hasFailed && <ProjectFilesPagination page={page} perPage={perPage} total={total}
            onPage={next => updateParams({ page: next > 1 ? String(next) : null })} onPerPage={next => updateParams({ per_page: next === DEFAULT_PAGE_SIZE ? null : String(next), page: null })} />}
        </>}
      </div>
      {canAdd && isPhone && <div data-bottom-bar className="absolute right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20">{newFileButton('shadow-float')}</div>}

      <EditFileDialog file={editing} onClose={() => setEditing(null)} />
      {openConnections && <DBConnectPanel open={isDbPanelOpen} onOpenChange={setIsDbPanelOpen} projects={projects} defaultProjectId={project ? String(project.id) : null}
        onImportComplete={uid => navigate(`/db-client/${uid}`)} />}
    </div>
  );
}

const LEGACY_TYPES: Record<string, FileTypeKey> = {
  notes: 'notes', erd: 'erd', flowchart: 'flowchart', flowcharts: 'flowchart', drawings: 'drawings', 'db-client': 'db-client',
};

/** Old per-feature URLs (`/table/:feature`) open the Project page, or the Dashboard when no Project was given. */
export function LegacyTableRedirect() {
  const { feature = '' } = useParams<{ feature: string }>();
  const [params] = useSearchParams();
  const workspace = params.get('workspace');
  if (!workspace) return <Navigate to="/" replace />;
  const next = new URLSearchParams();
  if (LEGACY_TYPES[feature]) next.set('type', LEGACY_TYPES[feature]);
  return <Navigate to={`/projects/${encodeURIComponent(workspace)}${next.size ? `?${next}` : ''}`} replace />;
}
