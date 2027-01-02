import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { toast } from 'sonner';
import type { WorkspaceContextValue } from '@/providers/WorkspaceContext';
import type { AIActionContextValue } from '@/contexts/AIActionContext';
import type { FileSessionScope } from '@/contexts/FileSessionContext';
import { FilePanesContext } from '@/contexts/FilePanesContext';
import { findPaneDocument, focusesPane, loadedPaneTitle, paneAddressUrl, paneDocumentTitle, paneKey, paneRequest, paneUrl, PANE_FIND, PANE_FLUSH_CHILDREN, PANE_RELEASE, PANE_REQUEST, PANE_RESERVE, validPaneFile, type OpenPane, type PaneFile } from '@/lib/file-panes';
import { flushPaneFile } from '@/lib/pane-save';
import { UnsavedChangesError } from '@/lib/failed-saves';
import { NativeFileSession, type FileSession } from './NativeFileSession';
import { ProjectFileTabs } from './ProjectFileTabs';
import { useSidebar } from './ui/sidebar';
import { knownFile } from '@/lib/known-files';
import { useSidebarInSplitView } from '@/hooks/useAutoCollapseSidebar';
import { FileBox } from './file-row/FileBox';
import { FileRow } from './file-row/FileRow';
import { Button } from './ui/button';
import { AlertDialog, AlertDialogContent, AlertDialogBody, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter } from './ui/alert-dialog';

// The replace dialog names each file's kind with the same label as its tab (ERD-007.4).
const PANE_LABEL: Record<PaneFile['type'], string> = { notes: 'Notes', erd: 'ERD Builder', flowchart: 'Flowchart', drawings: 'Drawings' };

function SplitViewSidebar({ isSplit }: { isSplit: boolean }) {
  useSidebarInSplitView(isSplit, useSidebar());
  return null;
}

export function FileWorkspace({ children, root, mainAI, teamState, discussionTarget, onFocusedSession, paneAIRef }: {
  children: ReactNode; root: WorkspaceContextValue; mainAI: AIActionContextValue; teamState: unknown; discussionTarget: HTMLElement | null; onFocusedSession: (session: FileSession | null) => void;
  /** Filled with a lookup of the AI scope of each open pane, for applying a reply to a file that is not focused. */
  paneAIRef?: MutableRefObject<((key: string) => AIActionContextValue | undefined) | null>;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  const [panes, setPanes] = useState<PaneFile[]>([]);
  const split = desktop && panes.length === 2;
  const [focused, setFocused] = useState('');
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const [pending, setPending] = useState<PaneFile | null>(null);
  // A file about to be created while two are open: the person picks the open file it replaces before it exists
  // (ERD-007.5). `reserved` holds that choice until the new file's route arrives.
  const [reserving, setReserving] = useState<((chosen: boolean) => void) | null>(null);
  const reserved = useRef<string | null>(null);
  // Name of the document each pane has loaded; it replaces the guess made when the pane was opened (BUG-045).
  const [loadedTitles, setLoadedTitles] = useState<Record<string, string>>({});
  const titleOf = (file: PaneFile) => loadedTitles[paneKey(file)] || file.title;
  const [replaceKey, setReplaceKey] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const lastRoute = useRef(location.pathname + location.search);
  const rollbackRoute = useRef<string | null>(null);
  const sessions = useRef(new Map<string, FileSession>());
  const scopes = useRef(new Map<string, FileSessionScope>());
  const host = useRef<HTMLDivElement>(null);
  const [percent, setPercent] = useState(50);
  const dragging = useRef(false);
  const team = teamState as { activeTeamId?: string | null; activeTeam?: { name?: string } | null; isLoading?: boolean; loadFailed?: boolean; fetchTeams?: unknown };
  // CloudFeatureRoute in a file pane needs loadFailed and fetchTeams to tell a failed plan request from a missing plan (BUG-089).
  const editorTeam = useMemo(() => ({ activeTeamId: team.activeTeamId, activeTeam: team.activeTeam, isLoading: team.isLoading, loadFailed: team.loadFailed, fetchTeams: team.fetchTeams }), [team.activeTeamId, team.activeTeam, team.isLoading, team.loadFailed, team.fetchTeams]);
  const match = location.pathname.match(/^\/(notes|diagrams|flowcharts|drawings)\/([^/]+)$/);
  const types: Record<string, PaneFile['type']> = { notes: 'notes', diagrams: 'erd', flowcharts: 'flowchart', drawings: 'drawings' };
  const type = match ? types[match[1]] : null;
  const currentDocument = type === 'notes' ? root.activeNote : type === 'erd' ? root.activeDiagram : type === 'flowchart' ? root.activeFlowchart : root.activeDrawing;
  const projectId = currentDocument?.project_id ?? currentDocument?.projectId;
  const loaded: PaneFile | null = type && currentDocument && projectId != null ? {
    type, uid: String(currentDocument.uid ?? currentDocument.id), title: currentDocument.title || currentDocument.name || 'Untitled', projectId: String(projectId),
  } : null;
  const current = loaded ?? panes[0] ?? null;
  // The page's own editor still holds a file as it was before a pane edited it, so it loads that file again when it shows
  // it next (BUG-185).
  const paneFiles = useRef(new Set<string>());
  const pageFile = !panes.length && match && loaded && [loaded.uid, String(currentDocument?.id)].includes(decodeURIComponent(match[2])) ? paneKey(loaded) : null;
  useEffect(() => {
    panes.forEach(file => paneFiles.current.add(paneKey(file)));
    if (pageFile && paneFiles.current.delete(pageFile)) void root.refreshActiveDocument();
  }, [panes, pageFile]);
  const projectIdInAddress = new URLSearchParams(location.search).get('pid');
  // The tabs follow the address at once, also while the file is still loading or when it could not be loaded.
  const addressUid = match ? decodeURIComponent(match[2]) : null;
  const isLoadedFile = Boolean(loaded) && [loaded!.uid, String(currentDocument?.id)].includes(addressUid ?? '');
  const known = type && addressUid ? knownFile(type, addressUid) : undefined;
  const openingFile = addressUid && !isLoadedFile ? { uid: addressUid, title: known?.title, project_id: known?.projectId ?? projectIdInAddress } : null;
  const scope = `${root.user?.id}:${root.teamScopeVersion}`;
  useLayoutEffect(() => {
    if (!paneAIRef) return;
    paneAIRef.current = key => panes.some(file => paneKey(file) === key) ? sessions.current.get(key)?.ai : undefined;
    return () => { paneAIRef.current = null; };
  }, [paneAIRef, panes]);
  const publish = useCallback((key: string, session: FileSession) => {
    sessions.current.set(key, session);
    const title = loadedPaneTitle(session.file, session.workspace.activeDocument);
    if (title) setLoadedTitles(titles => titles[key] === title ? titles : { ...titles, [key]: title });
    if (key === focusedRef.current) onFocusedSession(session);
  }, [onFocusedSession]);
  useEffect(() => { onFocusedSession(sessions.current.get(focused) ?? null); }, [focused, onFocusedSession]);
  useEffect(() => () => onFocusedSession(null), [onFocusedSession]);
  useEffect(() => {
    setPanes([]); setPending(null); setFocused(''); setLoadedTitles({}); sessions.current.clear(); scopes.current.clear(); onFocusedSession(null);
    reserved.current = null; paneFiles.current.clear();
  }, [scope, onFocusedSession]);
  useEffect(() => {
    if (root.isPublicView) { setPanes([]); setPending(null); setFocused(''); onFocusedSession(null); }
  }, [root.isPublicView, onFocusedSession]);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const change = () => setDesktop(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  const flush = useCallback(async (file: PaneFile) => {
    const session = sessions.current.get(paneKey(file));
    if (!session) throw new Error('Wait for the editor to finish loading.');
    await session.flush();
  }, []);
  useEffect(() => {
    const save = (event: Event) => {
      if (panes.length) (event as CustomEvent<Promise<void>[]>).detail.push(Promise.all(panes.map(flush)).then(() => {}));
    };
    window.addEventListener(PANE_FLUSH_CHILDREN, save);
    return () => window.removeEventListener(PANE_FLUSH_CHILDREN, save);
  }, [panes, flush]);
  const perform = async (action: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await action(); } catch (error) { if (!(error instanceof UnsavedChangesError)) toast.error(error instanceof Error ? error.message : 'Could not switch files.'); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const focus = (file: PaneFile) => {
    focusedRef.current = paneKey(file); setFocused(paneKey(file));
    onFocusedSession(sessions.current.get(paneKey(file)) ?? null);
  };
  const takeReserved = () => {
    const key = reserved.current;
    reserved.current = null;
    return key && panes.some(file => paneKey(file) === key) ? key : null;
  };
  const open = (file: PaneFile) => {
    const base = panes[0] ?? current;
    if ((!desktop && !file.previewSchema) || !base || paneRequest(panes, base, file) === 'reject') return;
    if (panes.some(p => paneKey(p) === paneKey(file))) {
      if (file.previewSchema) setPanes(files => files.map(open => paneKey(open) === paneKey(file) ? file : open));
      focus(file); return;
    }
    if (!panes.length && paneKey(base) === paneKey(file)) return;
    if (panes.length === 2) {
      // A file created after its pane was chosen opens through here in split view, not through the route (ERD-007.5).
      const key = takeReserved();
      if (key) { void perform(async () => { await replacePane(file, key); }); return; }
      setPending(file); setReplaceKey(''); return;
    }
    void perform(async () => {
      if (!panes.length) await flushPaneFile(root);
      setPanes([...(panes.length ? panes : [base]), file]); focus(file);
    });
  };
  const replacePane = async (next: PaneFile, key: string) => {
    const replaced = panes.find(file => paneKey(file) === key);
    if (!replaced) return null;
    await flush(replaced); sessions.current.delete(key); scopes.current.delete(key);
    setPanes(panes.map(file => paneKey(file) === key ? next : file)); focus(next);
    return replaced;
  };
  const select = (file: PaneFile) => {
    if (panes.some(p => paneKey(p) === paneKey(file))) { focus(file); return; }
    if (panes.length === 2 && desktop) { open(file); return; }
    void perform(async () => {
      if (panes.length) await Promise.all(panes.map(flush)); else await flushPaneFile(root);
      setPanes([]); setFocused(''); onFocusedSession(null); navigate(paneUrl(file));
    });
  };
  const close = (file: PaneFile) => void perform(async () => {
    await flush(file);
    const remaining = panes.filter(p => paneKey(p) !== paneKey(file));
    sessions.current.delete(paneKey(file)); scopes.current.delete(paneKey(file));
    setPanes(remaining);
    if (remaining[0]) {
      focus(remaining[0]);
      if (location.pathname !== paneUrl(remaining[0]).split('?')[0]) navigate(paneUrl(remaining[0]), { replace: true });
    }
  });
  const onNavigate = (url: string) => {
    const destination = url.match(/^\/(notes|diagrams|flowcharts|drawings)\/([^/?]+)/);
    if (destination && current) {
      const nextType = types[destination[1]];
      const uid = decodeURIComponent(destination[2]);
      const opened = [...sessions.current.values()];
      const file = findPaneDocument(nextType, uid, [root, ...opened.map(session => session.workspace)], opened.map(session => ({ file: session.file, document: session.workspace.activeDocument })));
      select({ type: nextType, uid: String(file?.uid ?? file?.id ?? uid), title: paneDocumentTitle(file) || 'Untitled', projectId: String(file?.project_id ?? file?.projectId ?? current.projectId) });
    } else void perform(async () => {
      await Promise.all(panes.map(flush)); setPanes([]); setFocused(''); onFocusedSession(null); navigate(url);
    });
  };
  const requestRef = useRef(open);
  const navigateRef = useRef(onNavigate);
  navigateRef.current = onNavigate;
  const navigateSession = useCallback((url: string) => navigateRef.current(url), []);
  requestRef.current = open;
  useEffect(() => {
    const route = location.pathname + location.search;
    if (!panes.length) { lastRoute.current = route; return; }
    if (busy) return;
    if (lastRoute.current === route) return;
    if (match && (!loaded || (loaded.uid !== decodeURIComponent(match[2]) && String(currentDocument?.id) !== decodeURIComponent(match[2])))) return;
    const before = lastRoute.current;
    lastRoute.current = route;
    const existing = loaded && panes.find(file => paneKey(file) === paneKey(loaded));
    if (match && existing) { focus(existing); return; }
    if (match && loaded && panes.length === 2 && loaded.projectId === panes[0].projectId) {
      const key = takeReserved();
      if (key) { void perform(async () => { await replacePane(loaded, key); }); return; }
      rollbackRoute.current = before; setPending(loaded); setReplaceKey(''); return;
    }
    void perform(async () => {
      try {
        await Promise.all(panes.map(flush)); setPanes([]); setFocused(''); onFocusedSession(null);
      } catch (error) {
        lastRoute.current = before; navigate(before, { replace: true }); throw error;
      }
    });
  }, [location.pathname, location.search, loaded?.uid, loaded?.projectId, panes, busy, flush, navigate, onFocusedSession]);
  // The address bar shows the focused pane's file, so a copied link or a reload opens that file (BUG-049). It skips the
  // router on purpose: a router navigation would make the root workspace load the file the pane already has open.
  // Location is left out of the deps so a route change mid-flush is not overwritten.
  const shownUrl = useRef<string | null>(null);
  useEffect(() => {
    const file = panes.find(pane => paneKey(pane) === focused);
    const focusedUrl = file ? paneUrl(file) : null;
    const url = paneAddressUrl(focusedUrl, shownUrl.current, window.location.pathname + window.location.search, location.pathname + location.search);
    if (url) window.history.replaceState(window.history.state, '', url);
    shownUrl.current = focusedUrl;
  }, [panes, focused]);
  const cancelReplacement = () => {
    if (busy) return;
    if (reserving) { reserving(false); setReserving(null); return; }
    setPending(null);
    if (rollbackRoute.current) {
      lastRoute.current = rollbackRoute.current; navigate(rollbackRoute.current, { replace: true }); rollbackRoute.current = null;
    }
  };
  useEffect(() => {
    const request = (event: Event) => {
      const file = (event as CustomEvent).detail?.file;
      if (validPaneFile(file)) requestRef.current(file);
    };
    window.addEventListener(PANE_REQUEST, request);
    return () => window.removeEventListener(PANE_REQUEST, request);
  }, []);
  const findRef = useRef<(key: string) => OpenPane | null>(() => null);
  findRef.current = key => {
    const file = panes.find(pane => paneKey(pane) === key);
    const session = sessions.current.get(key);
    return file && session ? { workspace: session.workspace, isSplit: panes.length > 1, flush: session.flush, close: () => close(file) } : null;
  };
  useEffect(() => {
    const find = (event: Event) => {
      const { detail } = event as CustomEvent<{ key: string; pane: OpenPane | null }>;
      detail.pane = findRef.current(detail.key);
    };
    window.addEventListener(PANE_FIND, find);
    return () => window.removeEventListener(PANE_FIND, find);
  }, []);
  const splitRef = useRef({ split, projectId: panes[0]?.projectId });
  splitRef.current = { split, projectId: panes[0]?.projectId };
  useEffect(() => {
    const reserve = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId: string | null; handled: boolean; chosen: Promise<boolean> }>).detail;
      if (!detail || !splitRef.current.split || detail.projectId !== splitRef.current.projectId) return;
      detail.handled = true;
      detail.chosen = new Promise<boolean>(resolve => { setReplaceKey(''); setReserving(() => resolve); });
    };
    const release = () => { reserved.current = null; };
    window.addEventListener(PANE_RESERVE, reserve);
    window.addEventListener(PANE_RELEASE, release);
    return () => { window.removeEventListener(PANE_RESERVE, reserve); window.removeEventListener(PANE_RELEASE, release); };
  }, []);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!dragging.current || !host.current) return;
      const rect = host.current.getBoundingClientRect();
      setPercent(Math.max(30, Math.min(70, (event.clientX - rect.left) / rect.width * 100)));
    };
    const stop = () => { dragging.current = false; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
  }, []);
  if ((!match && !panes.length) || root.isPublicView) return <>{children}</>;
  // Without a loaded file only the parts around the route are left out. Another element tree here would mount the route again
  // each time a file opens or fails to load, and a new route loads its file: a failing file would load forever (BUG-204).
  const selected = panes.find(file => paneKey(file) === focused) ?? current;
  const selectedDocument = (selected ? sessions.current.get(paneKey(selected)) : undefined)?.workspace.activeDocument
    ?? (loaded && selected && paneKey(selected) === paneKey(loaded) ? currentDocument : undefined);
  // React 18 drops a boolean `inert`; the empty-string attribute is what blocks input while saves flush.
  // shortcut: React 18 only, switch back to `inert={busy}` when upgrading to React 19.
  const inertWhileBusy = (busy ? { inert: '' } : {}) as { inert?: boolean };
  return <FilePanesContext.Provider value={current && { files: panes, focused, desktop, canSplit: true, open, select, close, isBusy: busy }}>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {panes.length > 0 && selected
        ? <ProjectFileTabs host currentView={selected.type} currentFile={selectedDocument} />
        : type && !root.isPublicView && <ProjectFileTabs host currentView={type} currentFile={openingFile ?? currentDocument} />}
      {!panes.length ? <div className="flex min-h-0 flex-1 flex-col" {...inertWhileBusy}>
        {type && match && <FileRow key={`${type}:${match[2]}`} target={{ type, uid: decodeURIComponent(match[2]), projectId: projectIdInAddress }} teamName={team.activeTeam?.name} />}
        <FileBox type={type}>{children}</FileBox>
      </div> : <div ref={host} data-file-panes className="@container/panes flex min-h-0 flex-1 gap-2.5" aria-label="Open files">
        {panes.map((file, index) => {
          const key = paneKey(file);
          let sessionScope = scopes.current.get(key);
          if (!sessionScope) { sessionScope = { active: { current: focused === key }, host: { current: null } }; scopes.current.set(key, sessionScope); }
          return <div key={key} className={split ? 'contents' : focused === key ? 'contents' : 'hidden'}>
            {split && index === 1 && <div role="separator" aria-label="Resize editors" aria-orientation="vertical" aria-valuemin={30} aria-valuemax={70} aria-valuenow={Math.round(percent)} tabIndex={0}
              className="group/split relative w-2 shrink-0 cursor-col-resize touch-none rounded-full outline-none after:absolute after:top-1/2 after:left-1/2 after:h-10 after:w-1 after:-translate-1/2 after:rounded-full after:bg-border after:transition-colors hover:after:bg-muted-foreground focus-visible:after:bg-muted-foreground focus-visible:ring-2 focus-visible:ring-ring @max-[760px]/panes:hidden pointer-coarse:w-4 pointer-coarse:after:h-14"
              onPointerDown={event => { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); }}
              onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setPercent(value => Math.max(30, Math.min(70, value + (event.key === 'ArrowLeft' ? -2 : 2)))); } }} />}
            <section data-file-session={key} data-active={focused === key} aria-label={titleOf(file)} {...inertWhileBusy}
              onPointerDownCapture={event => { if (focusesPane(event.target)) focus(file); }}
              onFocusCapture={event => { if (focused !== key && focusesPane(event.target)) focus(file); }}
              // Side by side, `FileBox` draws a stronger line around the file in use, so it is clear which file the
              // top bar acts on (BUG-049). Without room for two files only that one shows.
              className="relative flex min-h-0 min-w-0 flex-1 flex-col data-split:flex-[var(--pane-grow)_1_0%] @max-[760px]/panes:data-[active=false]:hidden" data-split={split || undefined}
              style={split ? { '--pane-grow': index === 0 ? percent : 100 - percent } as CSSProperties : undefined}>
              <div ref={sessionScope.host} className="relative isolate flex min-h-0 flex-1 flex-col [transform:translateZ(0)]">
                <NativeFileSession file={file} active={focused === key} scope={sessionScope} root={root} mainAI={mainAI} teamState={editorTeam} discussionTarget={discussionTarget} onUpdate={publish} onNavigate={navigateSession} />
              </div>
            </section>
          </div>;
        })}
      </div>}
    </div>
    <SplitViewSidebar isSplit={split} />
    <AlertDialog open={!!pending || !!reserving} onOpenChange={value => { if (!value) cancelReplacement(); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Two files are already open</AlertDialogTitle><AlertDialogDescription>
          Split view shows two files at a time. Choose the one that {pending ? <strong>{titleOf(pending)}</strong> : 'the new file'} takes the place of; it stays saved in this Project.
        </AlertDialogDescription></AlertDialogHeader>
        <AlertDialogBody>
          <RadioGroup aria-label="File to replace" value={replaceKey} onValueChange={value => setReplaceKey(String(value))} className="flex flex-col gap-2">
            {panes.map(file => <label key={paneKey(file)} className="flex cursor-pointer items-center gap-3 rounded-lg border p-3">
              <Radio.Root value={paneKey(file)} className="flex size-4 shrink-0 items-center justify-center rounded-full border border-input data-checked:border-primary focus-visible:ring-2 focus-visible:ring-ring"><Radio.Indicator className="size-2 rounded-full bg-primary" /></Radio.Root>
              <span className="min-w-0"><span className="block truncate">{titleOf(file)}</span><span className="text-xs text-muted-foreground">{PANE_LABEL[file.type]}</span></span>
            </label>)}
          </RadioGroup>
        </AlertDialogBody>
        <AlertDialogFooter><Button variant="secondary" disabled={busy} onClick={cancelReplacement}>Cancel</Button>
          <Button disabled={!replaceKey || busy} onClick={() => {
            if (reserving) { reserved.current = replaceKey; reserving(true); setReserving(null); return; }
            void perform(async () => {
              if (!pending) return;
              const replaced = await replacePane(pending, replaceKey);
              if (!replaced) return;
              setPending(null);
              rollbackRoute.current = null;
              if (loaded && paneKey(loaded) === paneKey(replaced)) navigate(paneUrl(pending), { replace: true });
            });
          }}>{reserving ? 'Create here' : 'Replace file'}</Button></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </FilePanesContext.Provider>;
}
