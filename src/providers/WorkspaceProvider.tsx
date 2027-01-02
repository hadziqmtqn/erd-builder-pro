import { fileAccessRole, isFileViewer } from '@/lib/fileOwnership';
import { useEditorActive, useFileSession } from '@/contexts/FileSessionContext';
import { flushWorkspaceEditors } from '@/lib/file-panes';
import { isSyncShortcut } from '@/lib/shortcuts';
import { EntityNodeProvider } from '@/contexts/EntityNodeContext';
import React, {
  useState, useCallback, useEffect, useMemo, useRef,
} from 'react';
import {
  Node, Edge, OnNodesChange, OnEdgesChange, OnConnect,
} from '@xyflow/react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { copyMarkdownToClipboard } from '../lib/markdownUtils';

// Components
import { NotesPage } from '@/components/pages/NotesPage';
import { DashboardPage } from '@/components/pages/DashboardPage';
import { FlowchartPage } from '@/components/pages/FlowchartPage';

// Hooks
import { useAuth } from '../hooks/useAuth';
import { useDiagrams } from '../hooks/useDiagrams';
import { useNotes } from '../hooks/useNotes';
import { useProjects } from '../hooks/useProjects';
import { useDrawings } from '../hooks/useDrawings';
import { useFlowcharts } from '../hooks/useFlowcharts';
import { useTrash } from '../hooks/useTrash';
import { useConnectionStatus } from '../hooks/useConnectionStatus';
import { offerLatestVersion, useSyncService } from '../hooks/useSyncService';
import { shouldOfferInstall, usePWAInstall } from '../hooks/usePWAInstall';
import { useRealtimeSync } from '../hooks/useRealtimeSync';
import { openFileEventsPath, useFileChanges } from '../hooks/useFileChanges';
import { documentVersionKey, getCachedDiagramVersion } from '../lib/diagramVersioning';
import { newestFile, savedBeforeLeaving, type FailedSaves } from '../lib/failed-saves';
import { ShownDocuments } from '../lib/shown-documents';
import { useERDSession } from '../hooks/useERDSession';
import { usePublicErdCanvas } from '../hooks/usePublicErdCanvas';
import { useSQLGenerator } from '../hooks/useSQLGenerator';
import { useUpdateCheck } from '../hooks/useUpdateCheck';
import { useVersionCheck } from '../hooks/useVersionCheck';
import { useImageExporter } from '../hooks/useImageExporter';
import {
  useBroadcastChannel, BroadcastMessageType,
} from '../hooks/useBroadcastChannel';
import { useSidebarHandlers } from '../hooks/useSidebarHandlers';
import { useTrashHandlers } from '../hooks/useTrashHandlers';
import { useWorkspaceCallbacks } from '../hooks/useWorkspaceCallbacks';
import { useAutoSave } from '../hooks/useAutoSave';
import { useFailedSaves } from '../hooks/useFailedSaves';
import { leaveWithoutSaving } from '../hooks/useLeaveGuard';
import { useSaveBeforeLeaving } from '../hooks/useSaveBeforeLeaving';
import { useReplaceActiveDocument } from '../hooks/useReplaceActiveDocument';
import { useWaitingTableEdit } from '../hooks/useWaitingTableEdit';
import { useDiagramNavigation } from '../hooks/useDiagramNavigation';
import { useNoteNavigation } from '../hooks/useNoteNavigation';
import { useFlowchartNavigation } from '../hooks/useFlowchartNavigation';
import { useNoteChangeHandler } from '../hooks/useNoteChangeHandler';
import { useDrawingChangeHandler } from '../hooks/useDrawingChangeHandler';
import { useFlowchartChangeHandler } from '../hooks/useFlowchartChangeHandler';
import { useFocusSync } from '../hooks/useFocusSync';
import { useDocumentActions } from '../hooks/useDocumentActions';
import { useAppMetadata } from '../hooks/useAppMetadata';
import { useFileOperations } from '../hooks/useFileOperations';
import { useActiveItemGuard } from '../hooks/useActiveItemGuard';

// Lib & Types
import { getSharePathInfo } from '../lib/urlUtils';
import { takeBackDuplicateTableName, tellDuplicateTableName } from '../lib/table-names';
import { toast } from 'sonner';
import { Entity, DraftType, AppView } from '../types';

// ──────────────────────────────────────────────────────
// View derivation from URL (replaces useState + effect)
// ──────────────────────────────────────────────────────
function deriveViewFromPath(pathname: string): AppView {
  const share = getSharePathInfo(pathname);
  if (share) return share.type as AppView;
  if (pathname === '/trash') return 'trash';
  if (pathname === '/ai-settings') return 'ai-settings';
  if (pathname === '/backups') return 'backups';
  if (pathname === '/changelog') return 'changelog';
  if (pathname.startsWith('/table/')) {
    const match = pathname.match(/^\/table\/([^/]+)$/);
    if (match) {
      if (match[1] === 'db-client') return 'erd';
      const valid = ['erd', 'notes', 'drawings', 'flowchart'];
      if (valid.includes(match[1])) return match[1] as AppView;
    }
  }
  if (pathname.startsWith('/notes/')) return 'notes';
  if (pathname.startsWith('/diagrams/')) return 'erd';
  if (pathname.startsWith('/drawings/')) return 'drawings';
  if (pathname.startsWith('/flowcharts/')) return 'flowchart';
  return (localStorage.getItem('erd-builder-last-view') as AppView) || 'notes';
}


import { ERDCanvasProvider, SettledERDCanvasProvider, useSettledERDCanvasSnapshot } from '@/contexts/ERDCanvasContext';
import { useStableHandlers } from '@/hooks/useStableHandlers';
import { WorkspaceContext, WorkspaceContextValue, FlowchartExportHandler, useWorkspace } from './WorkspaceContext';

// ──────────────────────────────────────────────────────
// Provider
// ──────────────────────────────────────────────────────
interface WorkspaceProviderProps {
  children: React.ReactNode;
  isPublicView: boolean;
  publicData: any;
  handleLogout: () => Promise<void>;
}

export function WorkspaceProvider({
  children,
  isPublicView: _isPublicView,
  publicData: _publicData,
  handleLogout: _handleLogout,
}: WorkspaceProviderProps) {
  const fileSession = useFileSession();
  const editorActive = useEditorActive();
  const navigate = useNavigate();
  const location = useLocation();
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;
  const [tableSearchParams, setTableSearchParams] = useSearchParams();

  // ── Derived view from URL ──
  const view = useMemo(() => deriveViewFromPath(location.pathname), [location.pathname]);
  // The open Project page (`/projects/:key`) is the Project new files default to (COL-008).
  const projectKey = location.pathname.match(/^\/projects\/([^/]+)$/)?.[1];
  const selectedWorkspaceUid = projectKey ? decodeURIComponent(projectKey) : null;
  const [sidebarViewState, setSidebarViewState] = useState<AppView>(() => {
    const saved = localStorage.getItem('erd-builder-last-sidebar-view') as AppView;
    return saved || 'notes';
  });
  const sidebarView = useMemo(() => {
    const sidebarFeatures: AppView[] = ['erd', 'notes', 'drawings', 'flowchart'];
    if (sidebarFeatures.includes(view)) {
      localStorage.setItem('erd-builder-last-sidebar-view', view);
      return view;
    }
    return sidebarViewState;
  }, [view, sidebarViewState]);

  // Persist last view
  useEffect(() => {
    if (!getSharePathInfo()) {
      localStorage.setItem('erd-builder-last-view', view);
    }
  }, [view]);

  // ── Modal States ──
  const [isPermanentDeleteConfirmOpen, setIsPermanentDeleteConfirmOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<{ id: number | string; type: string; uid?: string; name?: string } | null>(null);
  const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [renameProjectId, setRenameProjectId] = useState('none');
  const [isImportNoteModalOpen, setIsImportNoteModalOpen] = useState(false);
  const [isExportNoteModalOpen, setIsExportNoteModalOpen] = useState(false);
  const [isDuplicateDialogOpen, setIsDuplicateDialogOpen] = useState(false);
  const [duplicateName, setDuplicateName] = useState('');
  const [editDialogNote, setEditDialogNote] = useState<any | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createDialogView, setCreateDialogView] = useState('notes');

  // ── Settings Modal State ──
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState('account');

  // ── Theme State ──
  const [theme, setThemeState] = useState<'light' | 'dark' | 'system'>(() => {
    return (localStorage.getItem('erd-builder-theme') as 'light' | 'dark' | 'system') || 'system';
  });

  // Compute resolved theme immediately — no hardcoded default
  const getResolvedTheme = useCallback((t: 'light' | 'dark' | 'system'): 'light' | 'dark' => {
    if (t === 'system') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return t;
  }, []);

  const initialResolved = getResolvedTheme(
    (localStorage.getItem('erd-builder-theme') as 'light' | 'dark' | 'system') || 'system',
  );
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(initialResolved);

  // Persist theme preference
  const setTheme = useCallback((t: 'light' | 'dark' | 'system') => {
    localStorage.setItem('erd-builder-theme', t);
    setThemeState(t);
  }, []);

  // ── Safety Gate & Persistence State ──
  const isLocalSavingRef = useRef(false);
  const [isLocalSaving, setIsLocalSavingState] = useState(false);
  const setIsLocalSaving = useCallback(
    (val: boolean) => { isLocalSavingRef.current = val; setIsLocalSavingState(val); },
    [],
  );
  const lastLoadedDiagramIdRef = useRef<any>(null);
  const lastLoadedNoteIdRef = useRef<any>(null);
  const lastLoadedFlowchartIdRef = useRef<any>(null);
  const lastProcessedDrawingUrlRef = useRef('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isTeamScopeRefreshing, setIsTeamScopeRefreshing] = useState(false);
  const isIncomingSyncRef = useRef(false);
  const lastSaveCallRef = useRef(0);
  const initialFetchDoneRef = useRef(false);

  // Stable state refs
  const notesRef = useRef<any[]>([]);
  const flowchartsRef = useRef<any[]>([]);
  const nodesRef = useRef<any[]>([]);
  const edgesRef = useRef<any[]>([]);

  // ── Search State ──
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const fileSearchRef = useRef<HTMLInputElement | null>(null);
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [debouncedFileSearchQuery, setDebouncedFileSearchQuery] = useState('');

  // ── Compatibility adapters (navigation hooks still call setView/setSidebarView) ──
  // In the new architecture, view is derived from route — setView is a no-op
  const setViewCompat = useCallback((_v: any) => {}, []);
  const setSidebarViewCompat = useCallback(
    (v: any) => { setSidebarViewState(v); },
    [],
  );

  // ── Hooks ──
  const { isAuthenticated, isGuest, user } = useAuth();
  const isOnline = useConnectionStatus();
  const { triggerDebouncedSync, isSyncing, syncError, syncDrafts, checkAndClearStaleDrafts, hasPendingSyncs } = useSyncService(isAuthenticated, isGuest);
  const { isInstallable, installApp } = usePWAInstall();
  const { handleExportSQL } = useSQLGenerator();
  const { handleExportImage } = useImageExporter();

  // What this workspace itself shows: the page, each split-view pane and each tab can hold another version of a file.
  const [shownDocuments] = useState(() => new ShownDocuments());
  // Every save below goes through `failedSaves.run`, whoever asks for it (BUG-200).
  const settledRef = useRef<FailedSaves['onSettled']>(() => {});
  const { failedSaves, hasFailedSaves } = useFailedSaves((...save) => settledRef.current(...save));
  shownDocuments.onReplaced = (type, id) => { failedSaves.forget(type, id); };

  // Use props instead of local hook
  const isPublicView = _isPublicView;
  const publicData = _publicData;

  const {
    diagrams, setDiagrams, activeDiagramId, setActiveDiagramId,
    fetchDiagrams, createDiagram, updateDiagram, deleteDiagram, restoreDiagram, deleteDiagramPermanent, moveDiagramToProject, saveDiagram: saveDiagramRaw, showDbmlSource, isCanvasSaved,
    diagramsTotal, isLoading: isDiagramsLoading,
  } = useDiagrams(isAuthenticated, view, isGuest, shownDocuments);

  // A Team file opens read-only unless the user created it or holds Editor or Manager access to its Project; it is
  // then never written to the local draft or the server (DATA-004, COL-004). The Project list arrives further down, so read it by ref.
  const currentUserId = user?.id;
  const projectListRef = useRef<any[]>([]);
  const projectRoleOf = useCallback((file: any) => {
    const projectId = file?.project_id ?? file?.projectId;
    const project = projectListRef.current.find((item: any) => String(item.id) === String(projectId));
    return project?.access_role ?? project?.accessRole ?? null;
  }, []);
  const isReadOnlyFile = useCallback((file: any) => isFileViewer(file, currentUserId, isGuest, projectRoleOf(file)), [currentUserId, isGuest, projectRoleOf]);
  const getFileAccessRole = useCallback((file: any) => fileAccessRole(file, currentUserId, isGuest, projectRoleOf(file)), [currentUserId, isGuest, projectRoleOf]);
  const diagramListRef = useRef(diagrams);
  diagramListRef.current = diagrams;
  /** The canvas that is rendered now. A handler of an earlier render can still run while the next file opens. */
  const openCanvasRef = useRef({ id: activeDiagramId, nodes: [] as Node<Entity>[], edges: [] as Edge[], isLoading: false });
  const saveDiagram = useCallback<typeof saveDiagramRaw>(async (...args) => {
    const diagram = diagramListRef.current.find((item: any) => String(item.id) === String(activeDiagramId) || String(item.uid) === String(activeDiagramId));
    if (isReadOnlyFile(diagram)) return;
    // The canvas is empty until its file has loaded. Saving that would delete every table of the file (BUG-183).
    if (openCanvasRef.current.isLoading && args[0].length === 0) return;
    if (!activeDiagramId || view !== 'erd') return;
    return failedSaves.run(DraftType.ERD, activeDiagramId, () => saveDiagramRaw(...args));
  }, [activeDiagramId, view, isReadOnlyFile, saveDiagramRaw, failedSaves]);

  // ERD Session
  const broadcastRef = useRef<{
    move: (id: string, x: number, y: number) => void;
    update: (id: string, data: Entity) => void;
    edges: (edges: Edge[]) => void;
    delete: (id: string) => void;
  }>({ move: () => {}, update: () => {}, edges: () => {}, delete: () => {} });

  const erdOptions = useMemo(() => ({
    broadcastNodeMove: (id: string, x: number, y: number) => broadcastRef.current.move(id, x, y),
    broadcastNodeUpdate: (id: string, data: Entity) => broadcastRef.current.update(id, data),
    broadcastEdgesUpdate: (edges: Edge[]) => broadcastRef.current.edges(edges),
    onDeleteEntity: (id: string) => broadcastRef.current.delete(id),
    onDiagramShown: showDbmlSource,
  }), [showDbmlSource]);

  const {
    nodes, setNodes, onNodesChange,
    edges, setEdges, onEdgesChange,
    selectedNodeId, setSelectedNodeId,
    selectedEdgeId, setSelectedEdgeId,
    onConnect, addEntity, duplicateEntity, updateEntity, deleteEntity, handleEdgeUpdate, handleEdgeFlip, deleteEdge,
    handleDiagramSelect: selectDiagram, viewportRef,
    undo, redo, canUndo, canRedo, takeSnapshot, forgetUndoToast, isItemLoading: isERDItemLoading, loadFailure: diagramLoadFailure, saveCounter,
    onNodeDragStop, onMoveEnd,
    extractColumnIdFromHandle, getRelationKey, dedupeEdgesByRelation,
  } = useERDSession(isPublicView, isGuest, isAuthenticated, () => {}, erdOptions, view === 'erd', shownDocuments);
  openCanvasRef.current = { id: activeDiagramId, nodes, edges, isLoading: isERDItemLoading };

  usePublicErdCanvas(isPublicView && view === 'erd' ? publicData : null, setNodes, setEdges, viewportRef);

  // Effective ID for realtime sync
  const effectiveDiagramId = isPublicView ? publicData?.id : activeDiagramId;

  const { broadcastNodeMove, broadcastNodeUpdate, broadcastEdgesUpdate } = useRealtimeSync(
    effectiveDiagramId, setNodes, setEdges,
  );

  const handleEntityDelete = useCallback(async (id: string) => {
    const nextNodes = nodesRef.current.filter(node => node.id !== id);
    const nextEdges = edgesRef.current.filter(edge => edge.source !== id && edge.target !== id);
    await saveDiagram(nextNodes, nextEdges, viewportRef.current);
    lastSaveCallRef.current = Date.now();
    syncDrafts();
  }, [saveDiagram, viewportRef, syncDrafts]);

  useEffect(() => {
    broadcastRef.current = {
      move: broadcastNodeMove,
      update: broadcastNodeUpdate,
      edges: broadcastEdgesUpdate,
      delete: handleEntityDelete,
    };
  }, [broadcastNodeMove, broadcastNodeUpdate, broadcastEdgesUpdate, handleEntityDelete]);

  const {
    notes, setNotes, activeNoteUid, setActiveNoteUid, bumpContentVersion, getContentVersion,
    fetchNotes, createNote, updateNote, deleteNote, moveNoteToProject, saveNote: saveNoteRaw,
    restoreNote, deleteNotePermanent,
    notesTotal, isLoading: isNotesLoading, isItemLoading: isNoteItemLoading, noteLoadFailure, selectNote, showLatestNote, noteEdits, duplicateNote,
  } = useNotes(isGuest, shownDocuments);

  const {
    projects, setProjects, activeProjectId, setActiveProjectId, fetchProjects,
    createProject, updateProject, deleteProject,
    restoreProject, deleteProjectPermanent,
    isLoading: isProjectsLoading,
  } = useProjects(isGuest);
  projectListRef.current = projects;

  const {
    drawings, drawingsRef, setDrawings, isDrawingSaved, activeDrawingUid: activeDrawingId, setActiveDrawingUid: setActiveDrawingId,
    fetchDrawings, createDrawing, updateDrawing, deleteDrawing, moveDrawingToProject, saveDrawing: saveDrawingRaw,
    restoreDrawing, deleteDrawingPermanent,
    drawingsTotal,
    isLoading: isDrawingsLoading, isItemLoading: isDrawingItemLoading, drawingLoadFailure, selectDrawing, duplicateDrawing,
  } = useDrawings(isGuest, shownDocuments);

  const {
    flowcharts, setFlowcharts, activeFlowchartId, setActiveFlowchartId,
    fetchFlowcharts, createFlowchart, updateFlowchart, deleteFlowchart, moveFlowchartToProject, saveFlowchart: saveFlowchartRaw,
    restoreFlowchart, deleteFlowchartPermanent, flowchartsTotal,
    isLoading: isFlowchartsLoading, isItemLoading: isFlowchartItemLoading, flowchartLoadFailure, selectFlowchart, showLatestFlowchart, flowchartEdits,
  } = useFlowcharts(isGuest, shownDocuments);

  const saveNote = useCallback<typeof saveNoteRaw>(async (note, options) => (
    isReadOnlyFile(note) ? true : failedSaves.run(DraftType.NOTES, note.uid || note.id, () => saveNoteRaw(note, options),
      () => saveNoteRaw(newestFile(notesRef.current, note, 'title'), options))
  ), [isReadOnlyFile, saveNoteRaw, failedSaves]);
  const saveDrawing = useCallback<typeof saveDrawingRaw>(async (drawing) => (
    isReadOnlyFile(drawing) ? true : failedSaves.run(DraftType.DRAWINGS, drawing.uid || drawing.id, () => saveDrawingRaw(drawing),
      () => saveDrawingRaw(newestFile(drawingsRef.current, drawing, 'title', 'data')))
  ), [isReadOnlyFile, saveDrawingRaw, drawingsRef, failedSaves]);
  const saveFlowchart = useCallback<typeof saveFlowchartRaw>(async (flowchart) => (
    isReadOnlyFile(flowchart) ? true : failedSaves.run(DraftType.FLOWCHART, flowchart.uid || flowchart.id, () => saveFlowchartRaw(flowchart),
      () => saveFlowchartRaw(newestFile(flowchartsRef.current, flowchart, 'title', 'data')))
  ), [isReadOnlyFile, saveFlowchartRaw, failedSaves]);

  const { trashData, fetchTrash, restoreDbClient, deleteDbClientPermanent, isLoading: isTrashLoading } = useTrash(isGuest);

  // ── Broadcast ──
  const { broadcastMessage } = useBroadcastChannel(useCallback(async (message) => {
    if (message.type !== BroadcastMessageType.DRAFT_UPDATED) return;
    const { type: dataType, id } = message.payload;
    if (failedSaves.has(dataType as DraftType, id)) return; // Only this screen still has the edit.
    if (view === 'erd' && dataType === DraftType.ERD && String(id) === String(activeDiagramId)) {
      isIncomingSyncRef.current = true;
      (window as any).currentSyncIsSilent = true;
      // In place: a failed reload must not take away the canvas (BUG-204). The auto-save waits, as in any other reload.
      setIsRefreshing(true);
      try {
        await selectDiagram(String(id), setActiveDiagramId, { silent: true, force: true });
      } finally {
        setIsRefreshing(false);
      }
      setTimeout(() => { isIncomingSyncRef.current = false; }, 1000);
    } else if (view === 'notes' && dataType === DraftType.NOTES && String(id) === String(activeNoteUid)) {
      await selectNote(String(id), { silent: true });
    } else if (view === 'drawings' && dataType === DraftType.DRAWINGS && String(id) === String(activeDrawingId)) {
      await selectDrawing(String(id), { silent: true, keepUnsaved: true });
    } else if (view === 'flowchart' && dataType === DraftType.FLOWCHART && String(id) === String(activeFlowchartId)) {
      await selectFlowchart(String(id), { silent: true });
    }
  }, [view, activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId, selectDiagram, selectNote, selectDrawing, selectFlowchart, setActiveDiagramId]));

  // Sync refs with latest state
  useEffect(() => {
    notesRef.current = notes;
    flowchartsRef.current = flowcharts;
    nodesRef.current = nodes;
    edgesRef.current = edges;
  }, [notes, flowcharts, nodes, edges]);

  // ── Computed values ──
  const {
    currentActiveId, activeDocument,
    activeNote, activeDrawing, activeFlowchart,
    featureLabel, activeFileName, activeProjectName,
    activeFileUid, activeDiagram,
  } = useAppMetadata({
    view,
    isPublicView,
    publicData,
    activeDiagramId,
    activeNoteUid,
    activeDrawingId,
    activeFlowchartId,
    diagrams,
    notes,
    drawings,
    flowcharts,
    projects,
  });

  // Last loaded refs
  useEffect(() => {
    if (activeFlowchartId && !isFlowchartItemLoading) lastLoadedFlowchartIdRef.current = activeFlowchartId;
  }, [activeFlowchartId, isFlowchartItemLoading]);

  // Active item guard
  useActiveItemGuard({
    view, activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId,
    diagrams, notes, drawings, flowcharts, projects,
    isPublicView,
    setActiveDiagramId, setActiveNoteUid, setActiveDrawingId, setActiveFlowchartId,
    setActiveProjectId,
  });

  // ── Handlers ──
  const handleEntityUpdate = useCallback(async (editedEntity: Entity, options?: { immediate?: boolean }) => {
    // An edit sent while its file closes belongs to the canvas of this handler, and must not touch the next file.
    const isFileOpen = openCanvasRef.current.id === activeDiagramId;
    const canvas = isFileOpen ? openCanvasRef.current : { nodes, edges };
    // The table editor checks a new name too, but not when its canvas is gone. The other edits are saved (BUG-176).
    const updatedEntity = takeBackDuplicateTableName(editedEntity, canvas.nodes, tellDuplicateTableName);
    const current = canvas.nodes.find(node => node.id === updatedEntity.id);
    if (!current || JSON.stringify(current.data) === JSON.stringify(updatedEntity)) return;
    if (isFileOpen && !updateEntity(updatedEntity)) return;
    if (options?.immediate) {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        setIsLocalSaving(false);
      }
      const currentNodes = canvas.nodes.map(node =>
        node.id === updatedEntity.id ? { ...node, data: updatedEntity } : node,
      );
      if (isFileOpen) sentCanvasRef.current = { id: activeDiagramId, nodes: currentNodes, edges: canvas.edges };
      if (await saveDiagram(currentNodes, canvas.edges, viewportRef.current) === false) return false;
      lastSaveCallRef.current = Date.now();
      syncDrafts();
      broadcastNodeUpdate(updatedEntity.id, updatedEntity);
    }
  }, [activeDiagramId, nodes, edges, updateEntity, saveDiagram, viewportRef, syncDrafts, broadcastNodeUpdate]);

  /** The same for what is stored with a relationship, such as the name of its constraint. */
  const handleRelationshipUpdate = useCallback(async (edgeId: string, data: Record<string, any>) => {
    const isFileOpen = openCanvasRef.current.id === activeDiagramId;
    const canvas = isFileOpen ? openCanvasRef.current : { nodes, edges };
    if (!canvas.edges.some(edge => edge.id === edgeId)) return;
    if (isFileOpen) handleEdgeUpdate(edgeId, { data });
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      setIsLocalSaving(false);
    }
    const currentEdges = canvas.edges.map(edge => edge.id === edgeId ? { ...edge, data: { ...edge.data, ...data } } : edge);
    if (isFileOpen) sentCanvasRef.current = { id: activeDiagramId, nodes: canvas.nodes, edges: currentEdges };
    if (await saveDiagram(canvas.nodes, currentEdges, viewportRef.current) === false) return false;
    lastSaveCallRef.current = Date.now();
    syncDrafts();
  }, [activeDiagramId, nodes, edges, handleEdgeUpdate, saveDiagram, viewportRef, syncDrafts]);

  const { handleNoteChange, notesSaveTimeout, saveNoteNow, cancelPendingNoteSaves } = useNoteChangeHandler({
    activeNoteUid, isIncomingSyncRef, notesRef, lastLoadedNoteIdRef,
    lastSaveCallRef, bumpContentVersion, saveNote, setNotes,
    broadcastMessage, syncDrafts, isNoteItemLoading, edits: noteEdits,
  });

  const { handleDrawingChange, saveDrawingNow } = useDrawingChangeHandler({
    activeDrawingId, drawingsRef, isDrawingSaved,
    lastSaveCallRef, setIsLocalSaving, saveDrawing, setDrawings,
    broadcastMessage, triggerDebouncedSync, isRefreshing,
  });

  const { handleFlowchartChange, flowchartsSaveTimeoutRef, cancelPendingFlowchartSave } = useFlowchartChangeHandler({
    activeFlowchartId, isIncomingSyncRef, flowchartsRef, lastLoadedFlowchartIdRef,
    lastSaveCallRef, setIsLocalSaving, saveFlowchart, setFlowcharts,
    broadcastMessage, triggerDebouncedSync, isFlowchartItemLoading, edits: flowchartEdits,
  });

  const { saveTimeoutRef, sentCanvasRef, flushPendingSaves: flushAutoSave } = useAutoSave({
    saveCounter, isLocalSavingRef, lastLoadedDiagramIdRef,
    lastSaveCallRef, isAuthenticated, isGuest,
    view, isPublicView, activeDiagramId, nodes, edges, viewportRef,
    saveDiagram, isCanvasSaved, setIsLocalSaving, triggerDebouncedSync, broadcastMessage,
    isRefreshing, isERDItemLoading,
    activeNoteUid, notes, saveNote,
    activeDrawingId, drawings, saveDrawing: saveDrawingNow,
    activeFlowchartId, flowcharts, saveFlowchart,
    flowchartsSaveTimeoutRef, flowchartEdits,
    syncDrafts,
  });
  const { waitingTableEditRef, updateTable, updateRelationship, flushPendingSaves: flushEdits } = useWaitingTableEdit({ activeDiagramId, view, handleEntityUpdate, handleRelationshipUpdate, flushAutoSave, syncDrafts });
  const flushPendingSaves = useSaveBeforeLeaving({
    failedSaves, flush: flushEdits, saveNoteNow, activeNoteUid: view === 'notes' ? activeNoteUid : null, edits: [noteEdits, flowchartEdits],
    isLocalSavingRef, waitingTableEditRef, triggerDebouncedSync, pathnameRef, guardsAddress: !fileSession && !isPublicView,
  });
  settledRef.current = (type, id, outcome) => {
    // An edit without a timer waited only for this.
    const timer = type === DraftType.NOTES ? notesSaveTimeout : type === DraftType.FLOWCHART ? flowchartsSaveTimeoutRef : saveTimeoutRef;
    const edits = type === DraftType.NOTES ? noteEdits : flowchartEdits;
    if (!timer.current) {
      if (type !== DraftType.DRAWINGS) setIsLocalSaving(false);
      if (type !== DraftType.ERD && edits.waiting === String(id)) edits.waiting = null;
    }
    if (outcome === 'dropped') return;
    triggerDebouncedSync();
    broadcastMessage(BroadcastMessageType.DRAFT_UPDATED, type, id);
  };

  // ── Navigation hooks ──
  const { handleDiagramSelect } = useDiagramNavigation({
    diagrams, setDiagrams, activeDiagramId, setActiveDiagramId, view,
    setView: setViewCompat, setSidebarView: setSidebarViewCompat,
    setNodes, setEdges,
    selectDiagram, flushPendingSaves, isAuthenticated, isERDItemLoading,
    isTeamScopeRefreshing,
    lastLoadedDiagramIdRef,
  });

  const { handleNoteSelect } = useNoteNavigation({
    notes, setNotes, activeNoteUid, setActiveNoteUid, view,
    setView: setViewCompat, setSidebarView: setSidebarViewCompat,
    selectNote, flushPendingSaves, isAuthenticated, getContentVersion, projects, lastLoadedNoteIdRef,
  });

  const { handleFlowchartSelect } = useFlowchartNavigation({
    flowcharts, setFlowcharts, activeFlowchartId, setActiveFlowchartId, view,
    setView: setViewCompat, setSidebarView: setSidebarViewCompat,
    selectFlowchart, flushPendingSaves, isAuthenticated, projects, lastLoadedFlowchartIdRef,
  });

  async function handleDrawingSelect(uid: string) {
    const targetPath = '/drawings/' + uid;
    const isRouteSelection = pathnameRef.current === targetPath;
    if (activeDrawingId === uid && view === 'drawings') return;
    if (!await savedBeforeLeaving(flushPendingSaves)) return;
    if (isRouteSelection && pathnameRef.current !== targetPath) return;
    setSidebarViewState('drawings');
    setDrawings(prev => prev.map(d => String(d.uid ?? d.id) === uid ? { ...d, data: undefined } : d));
    lastProcessedDrawingUrlRef.current = targetPath;
    if (pathnameRef.current !== targetPath) navigate(targetPath, { replace: true });
    await selectDrawing(uid);
  }

  const openFilesRef = useRef<Record<string, unknown>>({});
  openFilesRef.current = { erd: activeDiagramId, notes: activeNoteUid, drawings: activeDrawingId, flowchart: activeFlowchartId };
  useEffect(() => { if (activeDiagramId) failedSaves.noteOpened(DraftType.ERD, activeDiagramId); }, [failedSaves, activeDiagramId]);
  // Undo belongs to the canvas on screen.
  useEffect(() => forgetUndoToast, [forgetUndoToast, activeDiagramId, view]);
  useEffect(() => { if (activeNoteUid) failedSaves.noteOpened(DraftType.NOTES, activeNoteUid); }, [failedSaves, activeNoteUid]);
  useEffect(() => { if (activeDrawingId) failedSaves.noteOpened(DraftType.DRAWINGS, activeDrawingId); }, [failedSaves, activeDrawingId]);
  useEffect(() => { if (activeFlowchartId) failedSaves.noteOpened(DraftType.FLOWCHART, activeFlowchartId); }, [failedSaves, activeFlowchartId]);

  /** Loads the open file's latest version in place. The answer is dropped when another file was opened, or `unwanted` says so. */
  const refreshActiveDocument = useCallback(async (unwanted?: () => boolean) => {
    const file = openFilesRef.current[view];
    const isStale = () => openFilesRef.current[view] !== file || !!unwanted?.();
    // The server does not have an edit that the browser did not store. Only Load latest and Restore version drop it.
    if (failedSaves.isUnsaved && !failedSaves.isHeld && !await failedSaves.retry()) return;
    setIsRefreshing(true);
    try {
      if (view === 'erd' && activeDiagramId) {
        const restored = await selectDiagram(activeDiagramId, setActiveDiagramId, { silent: true, force: true, isStale });
        if (restored) {
          setDiagrams(prev => prev.map(diagram =>
            String(diagram.id) === String(restored.id) || String(diagram.uid) === String(restored.uid)
              ? { ...diagram, ...restored }
              : diagram,
          ));
        }
      } else if (view === 'notes' && activeNoteUid) {
        await selectNote(activeNoteUid, { silent: true, contentVersionAtStart: getContentVersion(), isStale });
      } else if (view === 'drawings' && activeDrawingId) {
        await selectDrawing(activeDrawingId, { silent: true, isStale });
      } else if (view === 'flowchart' && activeFlowchartId) {
        await selectFlowchart(String(activeFlowchartId), { silent: true, isStale });
      }
    } catch (error) {
      console.error('Failed to refresh restored document:', error);
      toast.error('Version restored, but the current view could not be refreshed.');
    } finally {
      setIsRefreshing(false);
    }
  }, [view, activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId, selectDiagram, selectNote, selectDrawing, selectFlowchart, setActiveDiagramId, setDiagrams, getContentVersion]);

  // A guest has no other editors and no version history.
  const replaceDocument = useReplaceActiveDocument(
    !isGuest && view === 'notes' && activeNoteUid
      ? { type: DraftType.NOTES, route: 'notes', uid: activeNoteUid, edits: noteEdits, cancelEdit: cancelPendingNoteSaves, show: showLatestNote }
      : !isGuest && view === 'flowchart' && activeFlowchartId
        ? { type: DraftType.FLOWCHART, route: 'flowcharts', uid: String(activeFlowchartId), edits: flowchartEdits, cancelEdit: cancelPendingFlowchartSave, show: showLatestFlowchart }
        : null,
    refreshActiveDocument, setIsRefreshing,
  );
  const replaceActiveDocument = () => failedSaves.holdDuring(replaceDocument);

  useEffect(() => {
    const reload = () => { void failedSaves.holdDuring(() => refreshActiveDocument()); };
    window.addEventListener('document-conflict-resolved', reload);
    return () => window.removeEventListener('document-conflict-resolved', reload);
  }, [refreshActiveDocument]);

  // A read-only viewer has no local edits to lose, so other people's saves replace the view as they arrive (BUG-023).
  // An editor may be mid-edit, so they are offered the latest version instead of having it swapped under them.
  const liveUid = activeDocument?.uid ?? activeDocument?.id;
  const liveVersionId = view === 'erd' ? activeDiagramId : liveUid;
  useFileChanges(isPublicView || isGuest ? null : openFileEventsPath(view, liveUid, location.pathname), () => {
    if (isReadOnlyFile(activeDocument)) { void refreshActiveDocument(); return; }
    offerLatestVersion(view as DraftType, view === 'erd' ? activeDiagramId! : String(liveUid), {
      title: 'Someone else saved this file',
      description: 'Load the latest version to see their changes. Your unsaved edits are kept as a recovery copy.',
    });
  }, () => {
    // The user's role on this Project changed (BUG-061). The open file carries its own role from the server, which wins
    // over the Project list, so reload both. An unsynced local draft still wins over the reloaded content.
    void fetchProjects(false, debouncedSearchQuery);
    void refreshActiveDocument();
    toast.info('Your access to this Project changed.');
  }, () => (liveVersionId == null ? Promise.resolve(null) : getCachedDiagramVersion(documentVersionKey(view, liveVersionId))), (teamId) => {
    // Self-host has no Team live channel (BUG-079); this is the event Cloud's channel sends, so the Discussions badge,
    // the panel and the comment markers refresh the same way.
    window.dispatchEvent(new CustomEvent('cloud-workspace-sync', { detail: { teamId, eventType: 'cloud.workspace.sync', revision: String(Date.now()) } }));
  });

  // URL routing for /drawings/:uid
  useEffect(() => {
    if (!isAuthenticated || getSharePathInfo()) return;
    if (lastProcessedDrawingUrlRef.current === location.pathname) return;
    const m = location.pathname.match(/^\/drawings\/([^/]+)/);
    if (m) {
      lastProcessedDrawingUrlRef.current = location.pathname;
      handleDrawingSelect(m[1]);
    }
  }, [isAuthenticated, location.pathname, handleDrawingSelect]);

  // ── File operations ──
  const {
    handleImportMarkdown, handleCopyMarkdown,
    executeImportMarkdown, executeExportMarkdown,
  } = useFileOperations({
    activeNote, activeNoteUid, activeProjectId, createNote, saveNote,
    setActiveNoteUid, handleNoteChange, setIsImportNoteModalOpen,
  });

  // ── Sidebar handlers ──
  const {
    handleSidebarDiagramCreate, handleSidebarNoteCreate,
    handleSidebarDrawingCreate, handleSidebarFlowchartCreate,
    handleSidebarProjectCreate, handleSidebarProjectUpdate, handleSidebarProjectDelete,
  } = useSidebarHandlers({
    createDiagram, updateDiagram, deleteDiagram,
    createNote, updateNote, deleteNote,
    createDrawing, updateDrawing, deleteDrawing,
    createFlowchart, updateFlowchart, deleteFlowchart,
    createProject, updateProject, deleteProject,
    moveDiagramToProject, moveNoteToProject, moveDrawingToProject, moveFlowchartToProject,
    fetchProjects, fetchDiagrams, fetchNotes, fetchDrawings, fetchFlowcharts, fetchTrash,
    handleDiagramSelect, handleNoteSelect, handleDrawingSelect, handleFlowchartSelect,
    searchQuery, activeProjectId,
    notesRef, copyMarkdownToClipboard,
    setIsImportNoteModalOpen, setIsExportNoteModalOpen,
  });

  // ── Header handlers ──
  const handleHeaderSettingsSaved = useCallback(() => {
    fetchProjects(false, debouncedSearchQuery);
  }, [debouncedSearchQuery, fetchProjects]);

  const handleHeaderRename = useCallback(() => {
    if (!activeDocument) return;
    setNewName(activeDocument.title || activeDocument.name || '');
    const currentProject = projects?.find(
      (proj: any) => String(proj.id) === String(activeDocument.project_id)
        || String(proj.uid) === String(activeDocument.project_id)
        || String(proj.uid) === String(activeDocument.projects?.uid),
    );
    setRenameProjectId(currentProject ? String(currentProject.id) : 'none');
    setIsRenameDialogOpen(true);
  }, [activeDocument, projects]);

  const { handleOpenEditDocument, handleOpenCreateDocument } = useDocumentActions({
    view, notes, diagrams, drawings, flowcharts, projects,
    selectedWorkspaceUid,
    setEditDialogNote, setNewName, setRenameProjectId,
    setIsRenameDialogOpen, setCreateDialogOpen, setCreateDialogView,
  });

  const handleHeaderExportImage = useCallback(() => {
    if (activeDocument) handleExportImage(activeFileName || 'Untitled');
  }, [activeDocument, activeFileName, handleExportImage]);

  // Update check — centralised here, exposed via context to all consumers
  const { hasUpdate, latestVersion, isChecking: isCheckingUpdate, isDownloading: isDownloadingUpdate, checkNow: checkForUpdates, handleDownload: downloadUpdate } = useUpdateCheck(undefined, false, false);

  // Cross-platform version check (web, CLI, Docker, desktop).
  // Desktop: Tauri updater handles actual download/install. Web: this provides
  // the outdated badge in nav-user. Avatar dot = isWebOutdated || hasUpdate.
  const { isOutdated: isWebOutdated, latestVersion: latestWebVersion, currentVersion } = useVersionCheck();

  // Merge: desktop update takes priority (can actually install).
  // Web outdated flag is separate so the About dialog only shows Download button
  // when Tauri updater has a concrete update object.
  const mergedLatestVersion = latestVersion || latestWebVersion;
  const showOutdatedBadge = (hasUpdate || isWebOutdated) && Boolean(mergedLatestVersion);

  // ── Side Effects ──
  // PWA install toast
  useEffect(() => {
    // Not on the first visit, and in a corner so it does not cover the file tabs or the dashboard (ERD-007.6).
    if (isInstallable && shouldOfferInstall(localStorage, sessionStorage)) {
      toast('Install ERD Builder Pro', {
        description: 'Open it as an app from your desktop, with offline access.',
        action: { label: 'Install', onClick: () => installApp() },
        duration: 10000,
      });
    }
  }, [isInstallable, installApp]);

  // Without a connection an edit that still waits for its timer is stored at once. A file without edits is left alone.
  useEffect(() => {
    if (!isOnline && !isPublicView && isLocalSavingRef.current) {
      if (view === 'erd' && activeDiagramId) saveDiagram(nodes, edges, viewportRef.current);
      else if (view === 'notes' && activeNoteUid) {
        const n = notes.find(n => String(n.uid) === String(activeNoteUid));
        if (n) saveNote(n);
      } else if (view === 'drawings' && activeDrawingId) {
        const d = drawingsRef.current.find(d => String(d.uid ?? d.id) === String(activeDrawingId));
        if (d) saveDrawing(d);
      } else if (view === 'flowchart' && activeFlowchartId) {
        const f = flowcharts.find(f => String(f.uid ?? f.id) === String(activeFlowchartId));
        if (f) saveFlowchart(f);
      }
    }
  }, [isOnline, view, activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId, nodes, edges]);

  // Search debounce
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchQuery(searchQuery), 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedFileSearchQuery(fileSearchQuery), 300);
    return () => clearTimeout(timer);
  }, [fileSearchQuery]);

  // Fetch projects on search query change
  useEffect(() => {
    if (isAuthenticated && !isPublicView) {
      fetchProjects(false, debouncedSearchQuery);
    }
  }, [debouncedSearchQuery, fetchProjects, isAuthenticated, isPublicView]);

  // ── Theme: resolve + apply ──
  // Keep a ref so the mediaQuery change handler never goes stale
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    if (fileSession) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = (resolved: 'light' | 'dark') => {
      setResolvedTheme(resolved);
      const root = document.documentElement;
      const body = document.body;
      if (resolved === 'dark') {
        root.classList.add('dark');
        body.classList.add('dark');
      } else {
        root.classList.remove('dark');
        body.classList.remove('dark');
      }
    };

    // Resolve and apply on mount / theme change
    const current = themeRef.current;
    if (current === 'system') {
      applyTheme(mediaQuery.matches ? 'dark' : 'light');
    } else {
      applyTheme(current);
    }

    // Listen for system preference changes — always update when system changes
    const handler = () => {
      if (themeRef.current === 'system') {
        applyTheme(mediaQuery.matches ? 'dark' : 'light');
      }
    };
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, [theme, fileSession]);

  // ── Tauri: listen for OS theme changes ──
  useEffect(() => {
    if (fileSession) return;
    const isTauri = typeof window !== 'undefined' &&
      !!((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__);
    if (!isTauri) return;

    let unlisten: (() => void) | undefined;

    (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const appWindow = getCurrentWindow();

        // Initial sync: get current OS theme
        const osTheme = await appWindow.theme();
        if (osTheme && themeRef.current === 'system') {
          const resolved = osTheme as 'light' | 'dark';
          const root = document.documentElement;
          const body = document.body;
          if (resolved === 'dark') {
            root.classList.add('dark');
            body.classList.add('dark');
          } else {
            root.classList.remove('dark');
            body.classList.remove('dark');
          }
          setResolvedTheme(resolved);
        }

        // Listen for OS theme changes
        unlisten = await appWindow.onThemeChanged(({ payload: newTheme }) => {
          if (themeRef.current === 'system' && newTheme) {
            const resolved = newTheme as 'light' | 'dark';
            const root = document.documentElement;
            const body = document.body;
            if (resolved === 'dark') {
              root.classList.add('dark');
              body.classList.add('dark');
            } else {
              root.classList.remove('dark');
              body.classList.remove('dark');
            }
            setResolvedTheme(resolved);
          }
        });
      } catch (err) {
        console.warn('[Theme] Tauri theme API unavailable:', err);
      }
    })();

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Initial data fetch
  useEffect(() => {
    if (initialFetchDoneRef.current) return;
    if (!isAuthenticated || isPublicView) return;
    initialFetchDoneRef.current = true;
    fetchProjects(false, '');
  }, [isAuthenticated, isPublicView, fetchProjects]);

  // Fetch trash on trash view
  useEffect(() => {
    if (view === 'trash' && isAuthenticated && !isPublicView) {
      fetchTrash();
    }
  }, [view, isAuthenticated, isPublicView, fetchTrash]);

  // Clear stale drafts
  useEffect(() => {
    if (isAuthenticated && !isGuest) {
      if (diagrams.length > 0) checkAndClearStaleDrafts(DraftType.ERD, diagrams);
      if (notes.length > 0) checkAndClearStaleDrafts(DraftType.NOTES, notes);
      if (drawings.length > 0) checkAndClearStaleDrafts(DraftType.DRAWINGS, drawings);
      if (flowcharts.length > 0) checkAndClearStaleDrafts(DraftType.FLOWCHART, flowcharts);
    }
  }, [diagrams, notes, drawings, flowcharts, isAuthenticated, isGuest, checkAndClearStaleDrafts]);

  // Beforeunload safety gate
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isLocalSavingRef.current) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // Focus sync
  useFocusSync({
    isOnline, isAuthenticated, isPublicView, isRefreshing, isSyncing, isLocalSaving: isLocalSaving || hasFailedSaves, view,
    activeDiagramId, activeNoteUid, activeDrawingId, activeFlowchartId,
    selectNote, selectDrawing, selectFlowchart, notes, drawings, flowcharts,
    setIsRefreshing, getContentVersion, lastSaveCallRef, refreshActiveDocument, shownDocuments,
  });

  // Table view pagination
  const [tableRefreshKey, setTableRefreshKey] = useState(0);
  const triggerTableRefresh = useCallback(() => setTableRefreshKey(k => k + 1), []);
  const [pendingErdDiffTrigger, setPendingErdDiffTrigger] = useState(0);
  const triggerPendingErdDiff = useCallback(() => setPendingErdDiffTrigger(k => k + 1), []);
  const [tableLoadingState, setTableLoadingState] = useState<'idle' | 'loading'>('idle');

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!editorActive()) return;
      if (isSyncShortcut(e)) {
        e.preventDefault();
        if (hasPendingSyncs && !isSyncing && isOnline) syncDrafts();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [hasPendingSyncs, isSyncing, isOnline, syncDrafts]);

  // NotesPage custom events
  useEffect(() => {
    const onOpenExport = () => { if (editorActive()) setIsExportNoteModalOpen(true); };
    const onOpenImport = () => { if (editorActive()) setIsImportNoteModalOpen(true); };
    window.addEventListener('notes:open-export-modal', onOpenExport);
    window.addEventListener('notes:open-import-modal', onOpenImport);
    return () => {
      window.removeEventListener('notes:open-export-modal', onOpenExport);
      window.removeEventListener('notes:open-import-modal', onOpenImport);
    };
  }, []);

  // ── handleViewChange ──
  const handleViewChange = useCallback(async (newView: AppView, showTable?: boolean, workspaceUid?: string | null) => {
    if (!isOnline && !isPublicView) {
      toast.warning('You are offline', { id: 'offline-navigation', description: 'Other pages open again when the connection is back.' });
      return;
    }
    if (showTable) {
      // The file list closes the file too; it does not wait for the server.
      if (!await savedBeforeLeaving(() => flushPendingSaves({ upload: false }))) return;
    } else if (newView !== view && !await savedBeforeLeaving(flushPendingSaves)) return;
    if (newView !== 'trash' && newView !== 'changelog' && newView !== 'backups' && newView !== 'ai-settings') {
      setSidebarViewState(newView);
    }
    if (showTable) {
      setTableLoadingState('loading');
      setActiveNoteUid(null);
      setActiveDrawingId(null);
      setActiveDiagramId(null);
      setActiveFlowchartId(null);
      let tableUrl = '/table/' + newView;
      if (workspaceUid) tableUrl += '?workspace=' + encodeURIComponent(workspaceUid);
      if (tableUrl !== location.pathname + location.search) {
        navigate(tableUrl, { replace: true });
      }
      return;
    }
    if (!getSharePathInfo()) {
      let targetUrl: string | null = null;
      if (newView === 'notes' && activeNoteUid) targetUrl = '/notes/' + activeNoteUid;
      else if (newView === 'flowchart' && activeFlowchart) targetUrl = '/flowcharts/' + (activeFlowchart.uid || activeFlowchartId);
      else if (newView === 'erd' && activeDiagramId) targetUrl = '/diagrams/' + activeDiagramId;
      else if (newView === 'drawings' && activeDrawingId) targetUrl = '/drawings/' + activeDrawingId;
      else if (newView === 'trash') targetUrl = '/trash';
      else if (newView === 'ai-settings') { setSettingsTab('account'); setIsSettingsOpen(true); }
      else if (newView === 'backups') { setSettingsTab('backups'); setIsSettingsOpen(true); }
      else if (newView === 'changelog') { setSettingsTab('changelog'); setIsSettingsOpen(true); }
      else {
        setActiveNoteUid(null);
        setActiveDrawingId(null);
        setActiveDiagramId(null);
        setActiveFlowchartId(null);
        targetUrl = '/';
      }
      if (targetUrl && targetUrl !== location.pathname + location.search) {
        navigate(targetUrl, { replace: true });
      }
    }
  }, [view, isOnline, isPublicView, flushPendingSaves, location.pathname, location.search, navigate, activeNoteUid, activeFlowchart, activeFlowchartId, activeDiagramId, activeDrawingId]);

  // ── Permanent DELETE handler ──
  const confirmPermanentDelete = useCallback(async (): Promise<boolean | string> => {
    if (!itemToDelete) return false;
    const { id, type, uid } = itemToDelete;
    const remove: Record<string, (id: any) => Promise<boolean | string>> = {
      erd: deleteDiagramPermanent, notes: deleteNotePermanent, drawings: deleteDrawingPermanent, flowchart: deleteFlowchartPermanent, 'db-client': deleteDbClientPermanent,
    };
    const answer = type === 'project' ? await deleteProjectPermanent(id) : await remove[type](uid || String(id));
    if (answer === true) void fetchTrash();
    return answer;
  }, [itemToDelete, deleteProjectPermanent, deleteDiagramPermanent, deleteNotePermanent, deleteDrawingPermanent, deleteFlowchartPermanent, deleteDbClientPermanent, fetchTrash]);

  // ── Duplicate ──
  const handleDuplicate = useCallback(() => {
    if (!activeDocument) return;
    setDuplicateName(`${activeDocument.title || activeDocument.name} (Copy)`);
    setIsDuplicateDialogOpen(true);
  }, [activeDocument]);

  const executeDuplicate = useCallback(async () => {
    if (!activeDocument || !duplicateName.trim()) return;
    setIsRefreshing(true);
    try {
      if (view === 'notes') {
        const newNote = await duplicateNote(activeDocument.uid, duplicateName);
        if (newNote) {
          await handleNoteSelect(newNote.uid);
          fetchProjects(false, debouncedSearchQuery);
          toast.success('Note duplicated successfully');
        }
      } else if (view === 'drawings') {
        // A guest drawing has only an id.
        const newDrawing = await duplicateDrawing(activeDocument.uid ?? String(activeDocument.id), duplicateName);
        if (newDrawing) {
          await handleDrawingSelect(newDrawing.uid ?? String(newDrawing.id));
          fetchProjects(false, debouncedSearchQuery);
          toast.success('Drawing duplicated successfully');
        }
      } else {
        toast.info('Duplication for this document type is disabled.');
      }
    } catch (err) {
      console.error('Duplicate error:', err);
      toast.error('Failed to duplicate document.');
    } finally {
      setIsRefreshing(false);
      setIsDuplicateDialogOpen(false);
    }
  }, [activeDocument, duplicateName, view, duplicateNote, duplicateDrawing, handleNoteSelect, handleDrawingSelect, fetchProjects, debouncedSearchQuery]);

  // ── Workspace callbacks ──
  const {
    handleNodeClick, handleNodeDoubleClick, handleEdgeClick, handlePaneClick,
    handleMove, handleOpenImportModal, handleWorkspaceExportSQL,
    handleWorkspaceExportImage,
    selectedEntity,
  } = useWorkspaceCallbacks({
    isPublicView, setSelectedNodeId, setSelectedEdgeId,
    setIsImportModalOpen,
    viewportRef, publicData, diagrams, activeDiagramId,
    handleExportSQL, handleExportImage,
    nodes, edges, view,
    isDiagramsLoading, isERDItemLoading,
    isNotesLoading, isNoteItemLoading,
    isDrawingsLoading, isDrawingItemLoading,
    isFlowchartsLoading, isFlowchartItemLoading,
    selectedNodeId,
  });

  // ── Trash handlers ──
  const {
    handleTrashRestoreProject, handleTrashRestoreDiagram, handleTrashRestoreNote,
    handleTrashRestoreDrawing, handleTrashRestoreFlowchart, handleTrashRestoreDbClient,
    handleTrashProjectPermanentDelete, handleTrashDiagramPermanentDelete,
    handleTrashNotePermanentDelete, handleTrashDrawingPermanentDelete,
    handleTrashFlowchartPermanentDelete, handleTrashDbClientPermanentDelete,
  } = useTrashHandlers({
    restoreProject, restoreDiagram, restoreNote, restoreDrawing, restoreFlowchart, restoreDbClient,
    fetchTrash, fetchProjects, fetchDiagrams, fetchNotes, fetchDrawings, fetchFlowcharts,
    debouncedSearchQuery,
    setItemToDelete, setIsPermanentDeleteConfirmOpen,
    trashData,
  });

  // ── Pagination handle ──
  const handleWorkspaceFilter = useCallback((uid: string | null) => {
    setTableSearchParams((prev: URLSearchParams) => {
      const next = new URLSearchParams(prev);
      if (uid) {
        next.set('view', 'table');
        next.set('workspace', uid);
      } else {
        next.delete('workspace');
      }
      next.delete('page');
      return next;
    }, { replace: true });
  }, [setTableSearchParams]);

  const tablePage = parseInt(tableSearchParams.get('page') || '1', 10);

  // ── Breadcrumb state (set by Page components) ──
  const [breadcrumbLabel, setBreadcrumbLabel] = React.useState<string | null>(null);
  const [teamScopeVersion, setTeamScopeVersion] = useState(0);

  // Workspace switches must flush the latest canvas and editor state.
  const flushPendingSavesRef = useRef(flushPendingSaves);
  flushPendingSavesRef.current = flushPendingSaves;
  const flushCurrentPendingSaves = useCallback(() => fileSession
    ? flushPendingSavesRef.current()
    : flushWorkspaceEditors(flushPendingSavesRef.current), [fileSession]);

  const refreshTeamScope = useCallback(async () => {
    setIsTeamScopeRefreshing(true);
    setActiveDiagramId(null);
    setActiveNoteUid(null);
    setActiveDrawingId(null);
    setActiveFlowchartId(null);
    setActiveProjectId(null);
    setProjects([]);
    setDiagrams([]);
    setNotes([]);
    setDrawings([]);
    setFlowcharts([]);
    setNodes([]);
    setEdges([]);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setSearchQuery('');
    setFileSearchQuery('');
    setBreadcrumbLabel(null);
    setTableSearchParams(new URLSearchParams(), { replace: true });
    setTableLoadingState('loading');
    setTeamScopeVersion(version => version + 1);
    leaveWithoutSaving(() => navigate('/', { replace: true }));

    try {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      await Promise.all([
        fetchProjects(false, ''),
        fetchDiagrams(),
        fetchNotes(),
        fetchDrawings(),
        fetchFlowcharts(),
      ]);
      triggerTableRefresh();
    } finally {
      setIsTeamScopeRefreshing(false);
    }
  }, [
    fetchDiagrams, fetchDrawings, fetchFlowcharts, fetchNotes, fetchProjects,
    navigate, setActiveDiagramId, setActiveDrawingId, setActiveFlowchartId,
    setActiveNoteUid, setActiveProjectId, setDiagrams, setDrawings, setEdges, setProjects,
    setFileSearchQuery, setFlowcharts, setNodes, setNotes, setSearchQuery,
    setSelectedEdgeId, setSelectedNodeId, setTableSearchParams, setTableLoadingState,
    triggerTableRefresh,
  ]);

  // ── Flowchart SVG export handler (set by FlowchartView) ──
  const [flowchartExportHandler, setFlowchartExportHandler] = React.useState<FlowchartExportHandler | null>(null);

  /** A file in the Trash must not keep the user on its page because its last edit is not stored. */
  const forgetDeleted = (type: DraftType, files: any[], remove: (id: any) => Promise<boolean | void>) => async (id: string | number) => {
    const uid = files.find(file => [file.id, file.uid].some(own => String(own) === String(id)))?.uid ?? id;
    let isDeleted: boolean | void = false;
    await failedSaves.deleteFile(type, uid, async () => isDeleted = await remove(id));
    return Boolean(isDeleted);
  };

  // These close over canvas state or are recreated on every render; fixed identities keep the context value
  // stable while dragging.
  const stableHandlers = useStableHandlers({
    handleViewChange, handleDiagramSelect, handleDrawingSelect, refreshActiveDocument, replaceActiveDocument, handleEntityUpdate: updateTable, handleRelationshipUpdate: updateRelationship, handleSidebarDiagramCreate,
    handleSidebarNoteCreate, handleSidebarDrawingCreate, handleSidebarFlowchartCreate, handleSidebarProjectCreate, handleSidebarProjectUpdate, handleSidebarProjectDelete,
    executeImportMarkdown, executeExportMarkdown, executeDuplicate, onConnect, undo, redo,
    addEntity, duplicateEntity, deleteEntity, deleteEdge, handleEdgeUpdate, handleEdgeFlip,
    handleWorkspaceExportSQL, handleTrashRestoreProject, handleTrashRestoreDiagram, handleTrashRestoreNote, handleTrashRestoreDrawing, handleTrashRestoreFlowchart,
    handleTrashRestoreDbClient, confirmPermanentDelete, updateDiagram, updateNote, updateDrawing, updateFlowchart,
    deleteDiagram: forgetDeleted(DraftType.ERD, diagrams, deleteDiagram), deleteNote: forgetDeleted(DraftType.NOTES, notes, deleteNote),
    deleteDrawing: forgetDeleted(DraftType.DRAWINGS, drawings, deleteDrawing), deleteFlowchart: forgetDeleted(DraftType.FLOWCHART, flowcharts, deleteFlowchart),
    moveDiagramToProject, moveNoteToProject,
    moveDrawingToProject, moveFlowchartToProject,
  });

  // ── Context value ──
  const ctx = useMemo<WorkspaceContextValue>(() => ({
    ...stableHandlers,
    user,
    isGuest,
    isReadOnlyFile,
    getFileAccessRole,
    handleLogout: _handleLogout,

    view,
    sidebarView,

    isPublicView,
    publicData,

    diagrams, notes, drawings, flowcharts, projects, trashData, setNodes, setEdges,

    activeDiagramId, setActiveDiagramId,
    activeNoteUid, setActiveNoteUid,
    activeDrawingId, setActiveDrawingId,
    activeFlowchartId, setActiveFlowchartId,
    activeProjectId, setActiveProjectId,

    isDiagramsLoading,
    isNotesLoading,
    isDrawingsLoading,
    isFlowchartsLoading,
    isNoteItemLoading,
    isDrawingItemLoading,
    noteLoadFailure, drawingLoadFailure, flowchartLoadFailure, diagramLoadFailure,
    isFlowchartItemLoading,
    isERDItemLoading,
    isLoading: isProjectsLoading,
    isProjectsLoading,
    isLocalSaving: isLocalSaving || hasFailedSaves,
    isRefreshing,
    isTeamScopeRefreshing,
    isSyncing,
    isOnline,

    searchQuery, setSearchQuery,
    fileSearchQuery, setFileSearchQuery,
    fileSearchRef,

    selectedWorkspaceUid,
    handleWorkspaceFilter,

    activeDocument, activeNote, activeDiagram, activeDrawing, activeFlowchart,
    activeFileName, activeFileUid, activeProjectName,
    featureLabel, currentActiveId,

    handleNoteSelect, handleFlowchartSelect,
    refreshTeamScope, flushPendingSaves: flushCurrentPendingSaves, waitingTableEditRef, teamScopeVersion,
    handleNoteChange, cancelPendingNoteSaves, handleDrawingChange, handleFlowchartChange, noteEdits, flowchartEdits,

    isRenameDialogOpen, setIsRenameDialogOpen,
    isDuplicateDialogOpen, setIsDuplicateDialogOpen,
    isImportModalOpen, setIsImportModalOpen,
    isPermanentDeleteConfirmOpen, setIsPermanentDeleteConfirmOpen,
    isImportNoteModalOpen, setIsImportNoteModalOpen,
    isExportNoteModalOpen, setIsExportNoteModalOpen,
    newName, setNewName,
    renameProjectId, setRenameProjectId,
    duplicateName, setDuplicateName,
    itemToDelete, setItemToDelete,
    createDialogOpen, setCreateDialogOpen,
    createDialogView, setCreateDialogView,
    editDialogNote, setEditDialogNote,

    isSettingsOpen, setIsSettingsOpen,
    settingsTab, setSettingsTab,

    theme, setTheme, resolvedTheme,

    handleHeaderRename, handleHeaderSettingsSaved,
    handleHeaderExportImage,
    handleCopyMarkdown, handleImportMarkdown,
    handleDuplicate,

    handleOpenEditDocument, handleOpenCreateDocument,

    onNodesChange, onEdgesChange,
    selectedNodeId, setSelectedNodeId, selectedEdgeId, setSelectedEdgeId,
    selectedEntity, canUndo, canRedo,
    handleNodeClick, handleNodeDoubleClick, handleEdgeClick, handlePaneClick,
    handleMove, handleOpenImportModal,
    handleWorkspaceExportImage,
    takeSnapshot, onNodeDragStop, onMoveEnd,
    extractColumnIdFromHandle, getRelationKey, dedupeEdgesByRelation,

    viewportRef, lastLoadedDiagramIdRef,

    syncDrafts, triggerDebouncedSync, broadcastMessage, setIsLocalSaving, failedSaves, hasPendingSyncs, syncError,
    isInstallable, installApp,

    handleTrashProjectPermanentDelete, handleTrashDiagramPermanentDelete,
    handleTrashNotePermanentDelete, handleTrashDrawingPermanentDelete,
    handleTrashFlowchartPermanentDelete, handleTrashDbClientPermanentDelete, fetchTrash, isTrashLoading,

    saveDiagram, saveNote, saveDrawing, saveFlowchart,

    fetchProjects, fetchDiagrams, fetchNotes, fetchDrawings, fetchFlowcharts,

    notesTotal, diagramsTotal, drawingsTotal, flowchartsTotal,

    tableSearchParams, setTableSearchParams, tablePage,
    triggerTableRefresh, tableLoadingState, setTableLoadingState,
    pendingErdDiffTrigger, triggerPendingErdDiff,

    breadcrumbLabel, setBreadcrumbLabel,
    flowchartExportHandler, setFlowchartExportHandler,
    hasUpdate, latestVersion: mergedLatestVersion, isCheckingUpdate, isDownloadingUpdate,
    checkForUpdates, downloadUpdate,
    isWebOutdated, showOutdatedBadge,
  }), [
    stableHandlers,
    isReadOnlyFile, getFileAccessRole,
    user, isGuest, _handleLogout, view, sidebarView,
    isPublicView, publicData,
    diagrams, notes, drawings, flowcharts, projects, trashData, setNodes, setEdges,
    activeDiagramId, setActiveDiagramId, activeNoteUid, setActiveNoteUid,
    activeDrawingId, setActiveDrawingId, activeFlowchartId, setActiveFlowchartId,
    activeProjectId, setActiveProjectId,
    isDiagramsLoading, isNotesLoading, isDrawingsLoading, isFlowchartsLoading, isProjectsLoading,
    isNoteItemLoading, isDrawingItemLoading, isFlowchartItemLoading, isERDItemLoading,
    noteLoadFailure, drawingLoadFailure, flowchartLoadFailure, diagramLoadFailure,
    isLocalSaving, hasFailedSaves, isRefreshing, isSyncing, isOnline,
    searchQuery, setSearchQuery,
    fileSearchQuery, setFileSearchQuery, fileSearchRef,
    tableSearchParams, handleWorkspaceFilter,
    activeDocument, activeNote, activeDiagram, activeDrawing, activeFlowchart,
    activeFileName, activeFileUid, activeProjectName,
    featureLabel, currentActiveId,
    // Navigation/Content/Entity handlers — stable enough via hooks
    handleNoteSelect, handleFlowchartSelect,
    refreshTeamScope, flushCurrentPendingSaves, waitingTableEditRef, teamScopeVersion, isTeamScopeRefreshing,
    handleNoteChange, cancelPendingNoteSaves, handleDrawingChange, handleFlowchartChange, noteEdits, flowchartEdits,
    // Modal states — all booleans/strings
    isRenameDialogOpen, setIsRenameDialogOpen,
    isDuplicateDialogOpen, setIsDuplicateDialogOpen,
    isImportModalOpen, setIsImportModalOpen,
    isPermanentDeleteConfirmOpen, setIsPermanentDeleteConfirmOpen,
    isImportNoteModalOpen, setIsImportNoteModalOpen,
    isExportNoteModalOpen, setIsExportNoteModalOpen,
    newName, setNewName, renameProjectId, setRenameProjectId,
    duplicateName, setDuplicateName,
    itemToDelete, setItemToDelete,
    createDialogOpen, setCreateDialogOpen, createDialogView, setCreateDialogView,
    editDialogNote, setEditDialogNote,
    isSettingsOpen, setIsSettingsOpen, settingsTab, setSettingsTab,
    // Header handlers
    handleHeaderRename, handleHeaderSettingsSaved,
    handleHeaderExportImage,
    handleCopyMarkdown, handleImportMarkdown,
    handleDuplicate,
    handleOpenEditDocument, handleOpenCreateDocument,
    // ERD helpers
    onNodesChange, onEdgesChange,
    selectedNodeId, setSelectedNodeId, selectedEdgeId, setSelectedEdgeId,
    selectedEntity, canUndo, canRedo,
    handleNodeClick, handleNodeDoubleClick, handleEdgeClick, handlePaneClick,
    handleMove, handleOpenImportModal,
    handleWorkspaceExportImage,
    takeSnapshot, onNodeDragStop, onMoveEnd,
    extractColumnIdFromHandle, getRelationKey, dedupeEdgesByRelation,
    viewportRef, lastLoadedDiagramIdRef,
    syncDrafts, triggerDebouncedSync, broadcastMessage, setIsLocalSaving, failedSaves, hasPendingSyncs, syncError,
    isInstallable, installApp,

    handleTrashProjectPermanentDelete, handleTrashDiagramPermanentDelete,
    handleTrashNotePermanentDelete, handleTrashDrawingPermanentDelete,
    handleTrashFlowchartPermanentDelete, handleTrashDbClientPermanentDelete, fetchTrash, isTrashLoading,
    saveDiagram, saveNote, saveDrawing, saveFlowchart,

    fetchProjects, fetchDiagrams, fetchNotes, fetchDrawings, fetchFlowcharts,
    notesTotal, diagramsTotal, drawingsTotal, flowchartsTotal,
    tablePage,
    breadcrumbLabel, setBreadcrumbLabel,
    flowchartExportHandler, setFlowchartExportHandler,
    hasUpdate, mergedLatestVersion, isCheckingUpdate, isDownloadingUpdate,
    checkForUpdates, downloadUpdate,
    isWebOutdated, showOutdatedBadge,
    pendingErdDiffTrigger, triggerPendingErdDiff,
    theme, setTheme, resolvedTheme,
  ]);

  const activeSourceType = activeDocument?.source_type;
  const isActiveDiagramReadOnly = isPublicView || isReadOnlyFile(activeDiagram);
  const entityNodeContext = useMemo(() => ({
    isReadOnly: isActiveDiagramReadOnly,
    sourceType: activeSourceType,
    duplicateEntity: stableHandlers.duplicateEntity,
    setSelectedNodeId,
  }), [isActiveDiagramReadOnly, activeSourceType, stableHandlers.duplicateEntity, setSelectedNodeId]);
  const erdCanvas = useMemo(() => ({ nodes, edges }), [nodes, edges]);
  const settledErdCanvas = useSettledERDCanvasSnapshot(erdCanvas);

  return (
    <WorkspaceContext.Provider value={ctx}>
      <EntityNodeProvider value={entityNodeContext}>
      <ERDCanvasProvider value={erdCanvas}>
      <SettledERDCanvasProvider value={settledErdCanvas}>
      <NotesPage
        notes={notes}
        setNotes={setNotes}
        activeNoteUid={activeNoteUid}
        setActiveNoteUid={setActiveNoteUid}
        isAuthenticated={isAuthenticated}
        notesSaveTimeout={notesSaveTimeout}
        view={view}
        setView={setViewCompat}
        setSidebarView={setSidebarViewCompat}
      />
      <DashboardPage />
      <FlowchartPage />
      {children}
      </SettledERDCanvasProvider>
      </ERDCanvasProvider>
      </EntityNodeProvider>
    </WorkspaceContext.Provider>
  );
}

export { useWorkspace };
