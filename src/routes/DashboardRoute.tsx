import { useMemo, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import {
  FileText,
  FolderKanban,
  Plus,
  Clock,
  PenTool,
  Network,
  Database,
  DatabaseZap,
  Sparkles,
  Search,
  ArrowUpRight,
} from 'lucide-react';
import { useWorkspace } from '../providers/WorkspaceProvider';
import type { TeamsState } from '../hooks/useTeams';
import { apiFetch, isInstalledApp } from '../lib/api';
import { loadGuestDashboard } from '../lib/guest-files';

const typeConfig = [
  {
    key: 'notes',
    label: 'Notes',
    createLabel: 'Note',
    icon: FileText,
    color: 'text-amber-500',
    bg: 'bg-amber-500/10',
    route: '/table/notes',
    createFn: 'handleSidebarNoteCreate',
    totalKey: 'notesTotal' as const,
  },
  {
    key: 'diagrams',
    label: 'ERD Builder',
    createLabel: 'ERD Builder',
    icon: Database,
    color: 'text-cyan-400',
    bg: 'bg-cyan-500/20',
    route: '/table/erd',
    createFn: 'handleSidebarDiagramCreate',
    totalKey: 'diagramsTotal' as const,
  },
  {
    key: 'drawings',
    label: 'Drawings',
    createLabel: 'Drawing',
    icon: PenTool,
    color: 'text-violet-500',
    bg: 'bg-violet-500/10',
    route: '/table/drawings',
    createFn: 'handleSidebarDrawingCreate',
    totalKey: 'drawingsTotal' as const,
  },
  {
    key: 'flowcharts',
    label: 'Flowcharts',
    createLabel: 'Flowchart',
    icon: Network,
    color: 'text-emerald-500',
    bg: 'bg-emerald-500/10',
    route: '/table/flowcharts',
    createFn: 'handleSidebarFlowchartCreate',
    totalKey: 'flowchartsTotal' as const,
  },
];

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatTimeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString('en-US');
}

function getDocIcon(type: string) {
  switch (type) {
    case 'diagrams':
      return <Database className="h-4 w-4 text-blue-500" />;
    case 'notes':
      return <FileText className="h-4 w-4 text-amber-500" />;
    case 'drawings':
      return <PenTool className="h-4 w-4 text-violet-500" />;
    case 'flowcharts':
      return <Network className="h-4 w-4 text-emerald-500" />;
    case 'db-client':
      return <DatabaseZap className="h-4 w-4 text-cyan-400" />;
    default:
      return null;
  }
}

function isDbClientDiagram(doc: any): boolean {
  return (doc.source_type ?? doc.sourceType) === 'production_db';
}

function isDbClientFile(doc: any): boolean {
  return doc?._group === 'db-client' || doc?._type === 'db-client' || isDbClientDiagram(doc);
}

function getDocLabel(doc: any): string {
  switch (doc._type) {
    case 'diagrams': return isDbClientFile(doc) ? 'DB Client' : 'ERD Builder';
    case 'notes': return 'Note';
    case 'drawings': return 'Drawing';
    case 'flowcharts': return 'Flowchart';
    case 'db-client': return 'DB Client';
    default: return '';
  }
}

function getDocRoute(type: string, item: any) {
  const id = item.uid || item.id;
  if (isDbClientFile(item)) return `/db-client/${id}`;

  switch (type) {
    case 'diagrams':
      return `/diagrams/${id}`;
    case 'notes':
      return `/notes/${id}`;
    case 'drawings':
      return `/drawings/${id}`;
    case 'flowcharts':
      return `/flowcharts/${id}`;
    case 'db-client':
      return `/db-client/${id}`;
    default:
      return '/';
  }
}

export function DashboardRoute() {
  const navigate = useNavigate();
  const ctx = useWorkspace();
  const showDbClient = isInstalledApp();
  const teamState = useOutletContext<TeamsState>();
  const isCloudTeam = Boolean(ctx.user?.isSso && teamState.activeTeamId);
  const capabilityFor = (key: string) => key === 'diagrams' ? 'erd_builder' : key;
  const canUseCloudFeature = (key: string) => !isCloudTeam
    || (teamState.isAvailable && teamState.activeTeam?.capabilities?.[capabilityFor(key)] === true);
  const availableTypeConfig = typeConfig.filter((cfg) => canUseCloudFeature(cfg.key));

  const user = ctx.user;
  const userName = user?.user_metadata?.full_name || user?.user_metadata?.name || user?.email?.split('@')[0] || '';
  const [serverRecentDocs, setServerRecentDocs] = useState<any[] | null>(null);
  const [recentReady, setRecentReady] = useState(false);
  // Requests are numbered: an answer is used only when it is newer than `settled`.
  const recentRequests = useRef({ sent: 0, settled: 0 });

  // Only another user or Team clears the lists, before the screen is painted, and drops the answers still on their way.
  useLayoutEffect(() => {
    if (ctx.isGuest) return;
    setServerRecentDocs(null);
    setRecentReady(!user);
    const requests = recentRequests.current;
    return () => { requests.settled = requests.sent; };
  }, [ctx.isGuest, ctx.teamScopeVersion, user]);

  // Creating, deleting or restoring a file or Project, or applying an approved AI agent change, reloads the Projects
  // (BUG-158). The first request does not wait for them, and their arrival does not drop its answer.
  useEffect(() => {
    if (ctx.isGuest || !user) return;

    const requests = recentRequests.current;
    const request = ++requests.sent;
    const fetchRecentFiles = async () => {
      try {
        const response = await apiFetch('/api/search/recent');
        if (!response.ok) return;
        const body = await response.json();
        if (request <= requests.settled) return;
        requests.settled = request;
        setServerRecentDocs(Array.isArray(body.data) ? body.data : []);
        setRecentReady(true);
      } catch {
        // Keep local dashboard data as a fallback if the API is unavailable.
      } finally {
        // A failed request only ends the wait when no newer one can still answer.
        if (request > requests.settled && request === requests.sent) setRecentReady(true);
      }
    };

    void fetchRecentFiles();
  }, [ctx.isGuest, ctx.projects, ctx.teamScopeVersion, user]);

  // 10 most recently edited items across all types
  const recentDocs = useMemo(() => {
    if (serverRecentDocs) {
      return serverRecentDocs.map((doc: any) => ({
        ...doc,
        _type: doc.type,
        _group: doc.group,
        _workspace: doc.workspace?.name || doc.project?.name || '—',
        updated_at: doc.updated_at ?? doc.updatedAt,
      }));
    }

    const projectMap = new Map(
      (ctx.projects || []).map((p: any) => [String(p.id), p.name])
    )
    const getWorkspace = (doc: any) => {
      const pid = doc.project_id ?? doc.projectId
      return doc.projects?.name || doc.project?.name || (pid ? projectMap.get(String(pid)) : null) || '—'
    }
    const all = [
      ...(ctx.diagrams || []).filter((d: any) => !isDbClientDiagram(d)).map((d: any) => ({
        ...d,
        _type: 'diagrams' as const,
        _group: isDbClientDiagram(d) ? 'db-client' : 'diagrams',
        _workspace: getWorkspace(d),
      })),
      ...(ctx.notes || []).map((n: any) => ({ ...n, _type: 'notes' as const, _group: 'notes', _workspace: getWorkspace(n) })),
      ...(ctx.drawings || []).map((d: any) => ({ ...d, _type: 'drawings' as const, _group: 'drawings', _workspace: getWorkspace(d) })),
      ...(ctx.flowcharts || []).map((f: any) => ({ ...f, _type: 'flowcharts' as const, _group: 'flowcharts', _workspace: getWorkspace(f) })),
    ]
    return all
      .filter((d) => !d.is_deleted)
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .slice(0, 10);
  }, [ctx.diagrams, ctx.notes, ctx.drawings, ctx.flowcharts, ctx.projects, serverRecentDocs]);

  const [recentQuery, setRecentQuery] = useState('');
  const [recentFilter, setRecentFilter] = useState('all');
  const filteredRecentDocs = useMemo(() => {
    const query = recentQuery.trim().toLowerCase();
    return recentDocs.filter((doc: any) => {
      const matchesType = recentFilter === 'all' || doc._group === recentFilter;
      const name = doc.name || doc.title || '';
      return matchesType && (!query || `${name} ${doc._workspace}`.toLowerCase().includes(query));
    });
  }, [recentDocs, recentFilter, recentQuery]);

  // All non-deleted docs count
  const totalDocs = useMemo(() => {
    return (ctx.diagrams || []).filter((d: any) => !d.is_deleted && !isDbClientDiagram(d)).length +
      (ctx.notes || []).filter((n: any) => !n.is_deleted).length +
      (ctx.drawings || []).filter((d: any) => !d.is_deleted).length +
      (ctx.flowcharts || []).filter((f: any) => !f.is_deleted).length;
  }, [ctx.diagrams, ctx.notes, ctx.drawings, ctx.flowcharts]);

  // Workspace document counts — fetched from backend (accurate, not paginated)
  const [projectSummaries, setProjectSummaries] = useState<Record<string, any>>({});

  useEffect(() => setProjectSummaries({}), [ctx.teamScopeVersion]);

  // A guest's files and counts come from the browser storage: there is no server copy to ask for (ERD-012.1).
  useEffect(() => {
    if (!ctx.isGuest) return;
    let cancelled = false;
    void loadGuestDashboard()
      .then(({ recent, summaries }) => {
        if (cancelled) return;
        setServerRecentDocs(recent);
        setProjectSummaries(summaries);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setRecentReady(true); });
    return () => { cancelled = true; };
  }, [ctx.isGuest, ctx.projects]);

  const projectsWithCounts = useMemo(() => {
    return (ctx.projects || [])
      .filter((p: any) => !p.is_deleted)
      .map((p: any) => {
        const summary = projectSummaries[String(p.id)] || {};
        return {
          ...p,
          notesCount: summary.notes ?? 0,
          diagramsCount: summary.diagrams ?? 0,
          drawingsCount: summary.drawings ?? 0,
          flowchartsCount: summary.flowcharts ?? 0,
          dbClientsCount: summary.db_clients ?? 0,
          totalDocs: (summary.notes ?? 0) + (summary.diagrams ?? 0) + (summary.drawings ?? 0) + (summary.flowcharts ?? 0) + (summary.db_clients ?? 0),
        };
      })
      .sort((a: any, b: any) => b.totalDocs - a.totalDocs)
      .slice(0, 4);
  }, [ctx.projects, projectSummaries]);

  // Fetch summaries for visible projects
  useEffect(() => {
    if (ctx.isGuest) return;
    const activeProjects = (ctx.projects || []).filter((p: any) => !p.is_deleted).slice(0, 4);
    if (activeProjects.length === 0) return;

    let cancelled = false;
    const fetchAll = async () => {
      const results: Record<string, any> = {};
      for (const p of activeProjects) {
        try {
          const res = await apiFetch(`/api/projects/${p.id}/summary?include_db_client=${showDbClient}`);
          if (res.ok && !cancelled) {
            results[String(p.id)] = await res.json();
          }
        } catch {
          // Silently fail — counts will default to 0
        }
      }
      if (!cancelled) setProjectSummaries(results);
    };
    fetchAll();
    return () => { cancelled = true; };
  }, [ctx.isGuest, ctx.projects, showDbClient]);

  const [initialLoadDone, setInitialLoadDone] = useState(false);
  const isLoading = ctx.isLoading || ctx.isProjectsLoading;

  useEffect(() => {
    if (!isLoading) {
      setInitialLoadDone(true);
    }
  }, [isLoading]);

  // Show empty state as soon as projects are loaded and empty —
  // don't wait for documents to finish loading
  // After the first load a reload of the Projects keeps the content on screen (BUG-158).
  const dashboardReady = recentReady && (initialLoadDone || !isLoading);
  const isEmpty = dashboardReady && totalDocs === 0 && !serverRecentDocs?.length;

  // Show dashboard content as soon as we have projects or documents
  const showContent = dashboardReady && !isEmpty && initialLoadDone;

  const createDocument = (cfg: typeof typeConfig[number]) => {
    if (!canUseCloudFeature(cfg.key)) return;
    // The create dialog's view keys are 'erd' and 'flowchart', not the plural dashboard keys.
    (ctx as Record<string, any>).handleOpenCreateDocument?.(cfg.key === 'diagrams' ? 'erd' : cfg.key === 'flowcharts' ? 'flowchart' : cfg.key);
  };

  const lastDocument = recentDocs[0];

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto">
      {/* ── Greeting ── */}
      {userName && <div className="border-b border-border/60 px-5 py-5">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">{getGreeting()},</p>
            <h1 className="mt-0.5 text-xl font-semibold tracking-tight">{userName}</h1>
            <p className="mt-0.5 text-xs text-muted-foreground">Pick up where you left off.</p>
          </div>
          {showContent && canUseCloudFeature('diagrams') && (
            <button
              onClick={() => createDocument(typeConfig[1])}
              className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 sm:inline-flex"
            >
              <Plus className="size-3.5" />
              New ERD Builder
            </button>
          )}
        </div>
      </div>}

      {/* ── Empty state ── */}
      {isEmpty && (
          <div className="mx-auto flex max-w-2xl flex-col items-center justify-center px-6 py-20 text-center">
          <div className="size-16 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mb-5">
            <Sparkles className="size-7 text-primary" />
          </div>
          <h2 className="text-lg font-semibold text-foreground">Let's get started</h2>
          <p className="text-sm text-muted-foreground mt-1.5 max-w-md">
            Create your first document — notes, ERD Builder, flowcharts, or drawings —
            and start building your workspace.
          </p>
          <div className="flex flex-wrap justify-center gap-2 mt-5">
            {availableTypeConfig.map((cfg) => (
              <button
                key={cfg.key}
                onClick={() => createDocument(cfg)}
                className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-all hover:shadow-sm ${cfg.key === 'diagrams' ? 'border-cyan-400/50' : 'border-border/60'} ${cfg.bg} hover:scale-[1.02]`}
              >
                <cfg.icon className={`h-4 w-4 ${cfg.color}`} />
                New {cfg.createLabel}
              </button>
            ))}
          </div>
        </div>
      )}

      {showContent && (
        <main className="flex w-full flex-col gap-5 px-5 py-5">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(250px,0.65fr)]">
            <section className="relative overflow-hidden rounded-xl border border-primary/25 bg-linear-to-br from-primary/10 via-card to-card p-4">
              <div className="relative z-10 flex h-full min-h-32 flex-col justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-primary">Continue working</p>
                  {lastDocument ? (
                    <div className="mt-3 flex items-start gap-2.5">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background/80 shadow-sm">
                        {getDocIcon(lastDocument._type)}
                      </div>
                      <div className="min-w-0">
                        <h2 className="truncate text-lg font-semibold">{lastDocument.name || lastDocument.title || '(Untitled)'}</h2>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {getDocLabel(lastDocument)} · {lastDocument._workspace} · {formatTimeAgo(lastDocument.updated_at)}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <h2 className="mt-4 text-xl font-semibold">Create your first document</h2>
                  )}
                </div>
                <button
                  onClick={() => lastDocument ? navigate(getDocRoute(lastDocument._type, lastDocument)) : createDocument(typeConfig[1])}
                  className="inline-flex h-8 w-fit items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  {lastDocument ? 'Open document' : 'Create ERD Builder'}
                  <ArrowUpRight className="size-3.5" />
                </button>
              </div>
              <Sparkles className="absolute -bottom-8 -right-5 size-36 text-primary/10" />
            </section>

            <section className="rounded-xl border border-border/60 bg-card p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold">Create something new</h2>
                  <p className="mt-1 text-xs text-muted-foreground">Start with the format you need.</p>
                </div>
                <Plus className="size-4 text-muted-foreground" />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {availableTypeConfig.map((cfg) => (
                  <button
                    key={cfg.key}
                    onClick={() => createDocument(cfg)}
                    className="group flex min-h-14 flex-col items-start justify-between rounded-lg border border-border/60 bg-background px-2.5 py-2 text-left transition-colors hover:border-primary/40 hover:bg-accent/40"
                  >
                    <cfg.icon className={`size-4 ${cfg.color}`} />
                    <span className="text-xs font-medium">New {cfg.createLabel}</span>
                  </button>
                ))}
              </div>
            </section>
          </div>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(250px,0.65fr)]">
            <section className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <Clock className="size-4 text-muted-foreground" />
                    Recent files
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">Jump back into your latest work.</p>
                </div>
                <div className="relative w-full sm:w-52">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                  <input
                    value={recentQuery}
                    onChange={(event) => setRecentQuery(event.target.value)}
                    placeholder="Search files"
                    aria-label="Search recent files"
                    className="h-8 w-full rounded-lg border border-border/60 bg-card pl-8 pr-3 text-xs outline-none placeholder:text-muted-foreground/60 focus:border-primary/50"
                  />
                </div>
              </div>
              <div className="mb-2 flex items-center gap-1 overflow-x-auto pb-0.5">
                <button
                  onClick={() => setRecentFilter('all')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${recentFilter === 'all' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/50'}`}
                >All</button>
                {typeConfig.map((cfg) => (
                  <button
                    key={cfg.key}
                    onClick={() => setRecentFilter(cfg.key)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${recentFilter === cfg.key ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/50'}`}
                  >{cfg.label}</button>
                ))}
                {showDbClient && (
                  <button
                    onClick={() => setRecentFilter('db-client')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${recentFilter === 'db-client' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/50'}`}
                  >DB Client</button>
                )}
              </div>
              <div className="overflow-hidden rounded-lg border border-border/60 bg-card">
                {filteredRecentDocs.length === 0 ? (
                  <p className="px-4 py-10 text-center text-sm text-muted-foreground">No matching files.</p>
                ) : (
                  <>
                    <div className="hidden grid-cols-[minmax(0,1fr)_minmax(7rem,0.7fr)_auto_auto] gap-2.5 border-b border-border/50 px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sm:grid">
                      <span>File</span>
                      <span>Project</span>
                      <span>Updated</span>
                      <span aria-hidden="true" />
                    </div>
                    {filteredRecentDocs.map((doc: any) => (
                      <button
                        key={`${doc._type}-${doc.id}`}
                        onClick={() => navigate(getDocRoute(doc._type, doc))}
                        className="group grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2.5 border-b border-border/50 px-3 py-2.5 text-left last:border-0 hover:bg-accent/30 sm:grid-cols-[minmax(0,1fr)_minmax(7rem,0.7fr)_auto_auto]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-background">
                            {getDocIcon(doc._type)}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{doc.name || doc.title || '(Untitled)'}</p>
                            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{getDocLabel(doc)}</p>
                          </div>
                        </div>
                        <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:block">{doc._workspace}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{formatTimeAgo(doc.updated_at)}</span>
                        <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground/30 transition-colors group-hover:text-primary" />
                      </button>
                    ))}
                  </>
                )}
              </div>
            </section>

            {projectsWithCounts.length > 0 && (
              <section>
                <div className="mb-2">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <FolderKanban className="size-4 text-muted-foreground" />
                    Projects
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">Your projects at a glance.</p>
                </div>
                <div className="space-y-2">
                  {projectsWithCounts.map((p: any) => (
                    <button
                      key={p.id}
                      onClick={() => (ctx as any).onViewChange?.('erd', true, p.uid ?? p.id)}
                    className="group flex w-full items-center gap-2.5 rounded-lg border border-border/60 bg-card p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-accent/30"
                    >
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10">
                        <FolderKanban className="size-3.5 text-primary" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{p.name}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{p.totalDocs} {p.totalDocs === 1 ? 'file' : 'files'}</p>
                      </div>
                      <ArrowUpRight className="size-4 text-muted-foreground/30 transition-colors group-hover:text-primary" />
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </main>
      )}
    </div>
  );
}
