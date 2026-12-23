import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ProjectTabsContext } from '@/contexts/ProjectTabsContext';
import { FileWorkspace } from '@/components/FileWorkspace';
import { createdPaneFile, createInFilePane, paneUrl } from '@/lib/file-panes';
import type { FileSession } from '@/components/NativeFileSession';
import { WorkspaceContext, type WorkspaceContextValue } from '@/providers/WorkspaceContext';
import { AIActionScope, type AIActionContextValue } from '@/contexts/AIActionContext';
import { SettledERDCanvasProvider } from '@/contexts/ERDCanvasContext';
import { FileSessionContext } from '@/contexts/FileSessionContext';
import { cn } from '@/lib/utils';
import { flushWorkspaceChanges } from '@/lib/workspace-save';
import { noteAnchorText } from '@/lib/noteAnchorMerge';
import { toast } from 'sonner';

// Components
import { AppSidebar } from '@/components/app-sidebar';
import { MainHeader } from '@/components/MainHeader';
import { useAutoCollapseSidebar } from '@/hooks/useAutoCollapseSidebar';
import { FeedbackDialog } from '@/components/FeedbackDialog';
import { McpApprovalPrompt } from '@/components/mcp/McpApprovalPrompt';
import { TrialSurveyPanel } from '@/components/TrialSurveyPanel';
import { NotificationBell } from '@/components/NotificationBell';
import { MoveToTrashAlert } from '@/components/modals/MoveToTrashAlert';
import { DeleteEntityAlert } from '@/components/modals/DeleteEntityAlert';
import { RenameDocumentDialog } from '@/components/modals/RenameDocumentDialog';
import { DuplicateDocumentDialog } from '@/components/modals/DuplicateDocumentDialog';
import { ExportAllDialog } from '@/components/modals/ExportAllDialog';
import { ImportSQLModal } from '@/components/modals/ImportSQLModal';
import { RelationshipPropertiesModal } from '@/components/modals/RelationshipPropertiesModal';
import { shouldOpenRelationshipModal } from '@/lib/erd-relationship-modal';
import { ImportNoteModal } from '@/components/modals/ImportNoteModal';
import { ExportNoteModal } from '@/components/modals/ExportNoteModal';
import { NoteExporter } from '@/lib/exporters/note-exporter';
import { getMarkdownFromHtml } from '@/lib/markdownUtils';
import { buildEntityContextText } from '@/hooks/aiEntityContext';
import { OfflineOverlay } from '@/components/layout/OfflineOverlay';

// UI
import {
  SidebarInset,
  SidebarProvider,
} from '@/components/ui/sidebar';

import { useWorkspace } from '@/providers/WorkspaceProvider';
import { apiFetch, isInstalledApp } from '@/lib/api';
import { findOrCreateProject, loadSelectableProjects } from '@/lib/project-lookup';
import { useTeams, type TeamSummary } from '@/hooks/useTeams';

/** Replace parser-generated column UUID inside handle string with canvas column UUID.
 *  parseSQLToERD's column IDs are "col-xxx", so handles are "col-col-xxx-source".
 *  Strip the extra prefix, remap, then rebuild. */
function remapHandle(handle: string | null | undefined, colIdMap: Map<string, string>): string | null | undefined {
  if (!handle) return handle;
  const m = handle.match(/^(col-)+(col-[\w-]+)-(source|target)(-[lr])?$/);
  if (m) {
    const colId = m[2];
    const suffix = m[3] + (m[4] || '');
    const mapped = colIdMap.get(colId);
    return mapped ? `col-${mapped}-${suffix}` : handle;
  }
  return handle;
}

/** Remap column ID in handle string: "col-xxx-source" → "col-yyy-source" */
import { AIActionProvider, useAIAction } from '@/contexts/AIActionContext';
import { RightChatSidebar } from '@/components/ai/RightChatSidebar';
import { AIChatPanel } from '@/components/ai/AIChatPanel';
import { VersionHistoryPanel, type HistoryEntityType } from '@/components/history/VersionHistoryPanel';
import { RepositoryPanel } from '@/components/repository/RepositoryPanel';
import { DiscussionsPanel, type CollaborationContext, type CollaborationFeatureType } from '@/components/diagram/DiscussionsPanel';
import { closeRepositoryPreview } from '@/lib/repository-preview';
import { isRightPanelAvailable } from '@/lib/right-panel-availability';
import { isFileCreator } from '@/lib/fileOwnership';
import { useSettledERDCanvas } from '@/contexts/ERDCanvasContext';
import { getAppPageTitle } from '@/lib/app-page-title';
import { FILE_TYPES, cloudFeatureLock, openCloudPricing, setCloudPricingPortal } from '@/lib/file-types';
import { DBConnectPanel } from '@/components/db-connect/DBConnectPanel';

// ── Inner component that uses AIAction context ──

function AppLayoutInner({ root, session, mainAI, onFocusedSession }: { root: WorkspaceContextValue; session: FileSession | null; mainAI: AIActionContextValue; onFocusedSession: (session: FileSession | null) => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [tabsTarget, setTabsTarget] = useState<HTMLDivElement | null>(null);
  const paneAIRef = useRef<((key: string) => AIActionContextValue | undefined) | null>(null);
  const getPaneAI = useCallback((key: string) => paneAIRef.current?.(key), []);
  const [searchParams] = useSearchParams();
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [isExportAllOpen, setIsExportAllOpen] = useState(false);
  const [discussionTarget, setDiscussionTarget] = useState<HTMLSpanElement | null>(null);
  const [activeDbClient, setActiveDbClient] = useState<any>(null);
  const { rightPanelMode, setRightPanelMode, pendingPrompt, clearPrompt, pendingAction, clearPendingAction } = useAIAction();

  // ─── Derive AI entity context from current route ─────
  const entityContext = useMemo(() => {
    const m = (session ? paneUrl(session.file).split('?')[0] : location.pathname).match(/^\/(notes|diagrams|flowcharts|drawings|db-client)\/([^/]+)$/);
    if (!m) return null;
    const typeMap: Record<string, string> = {
      notes: 'note',
      diagrams: 'diagram',
      flowcharts: 'flowchart',
      drawings: 'drawing',
      'db-client': 'dbClient',
    };
    return { entityType: typeMap[m[1]], entityUid: m[2] };
  }, [location.pathname, session?.file.type, session?.file.uid]);
  const isActiveDiagramContext = entityContext?.entityType === 'diagram';
  const historyEntityType: HistoryEntityType | null = entityContext?.entityType === 'diagram'
    ? 'diagrams'
    : entityContext?.entityType === 'flowchart'
      ? 'flowcharts'
      : entityContext?.entityType === 'note'
        ? 'notes'
        : entityContext?.entityType === 'drawing'
          ? 'drawings'
          : null;

  useEffect(() => {
    if (entityContext?.entityType !== 'dbClient') {
      setActiveDbClient(null);
      return;
    }
    setActiveDbClient(null);
    let cancelled = false;
    apiFetch(`/api/db-clients/${encodeURIComponent(entityContext.entityUid)}`)
      .then(response => response.ok ? response.json() : null)
      .then(value => {
        if (!cancelled) setActiveDbClient(value);
      })
      .catch(() => { if (!cancelled) setActiveDbClient(null); });
    return () => { cancelled = true; };
  }, [entityContext, root.user?.id]);

  const {
    view, sidebarView,
    isPublicView, isOnline,
    projects, user,
    isProjectsLoading,
    handleLogout,
    handleViewChange,
    handleNoteSelect, handleDrawingSelect, refreshActiveDocument,
    handleSidebarProjectCreate, handleSidebarProjectUpdate, handleSidebarProjectDelete,
    handleWorkspaceFilter, selectedWorkspaceUid,
    handleHeaderDelete, handleHeaderRename, handleHeaderSettingsSaved,
    handleHeaderExportSQL, handleHeaderExportImage,
    handleOpenImportModal, isImportModalOpen, setIsImportModalOpen,
    handleExportMarkdown, handleCopyMarkdown, handleImportMarkdown, executeImportMarkdown, executeExportMarkdown,
    handleDuplicate,
    syncError, isSyncing, isLocalSaving, isRefreshing, hasPendingSyncs, syncDrafts,
    activeFileUid, currentActiveId, initialShareSettings,
    activeDocument, isGuest, isReadOnlyFile, getFileAccessRole,
    featureLabel, activeProjectName, activeFileName, hasActiveItem,
    activeNote, activeDrawing, activeFlowchart, activeDiagram,
    notes, diagrams, flowcharts, drawings,
    setNodes, setEdges,
    activeDiagramId, takeSnapshot, saveDiagram,
    triggerDebouncedSync, broadcastMessage,
    setIsLocalSaving, viewportRef, lastLoadedDiagramIdRef,
    fetchTrash,
    triggerTableRefresh,
    setTableLoadingState,
    setIsSettingsOpen, setSettingsTab,
    selectedNodeId, setSelectedNodeId, selectedEdgeId, setSelectedEdgeId,
    selectedEntity, deleteEntity, deleteEdge,
    updateDiagram, updateNote, updateDrawing, updateFlowchart,
    moveDiagramToProject, moveNoteToProject, moveDrawingToProject, moveFlowchartToProject,
    deleteDiagram, deleteNote, deleteDrawing, deleteFlowchart,
    handleSidebarDiagramCreate, handleSidebarNoteCreate, handleSidebarDrawingCreate, handleSidebarFlowchartCreate,
    isMoveToTrashAlertOpen, setIsMoveToTrashAlertOpen,
    isDeleteAlertOpen, setIsDeleteAlertOpen,
    isRenameDialogOpen, setIsRenameDialogOpen,
    isDuplicateDialogOpen, setIsDuplicateDialogOpen,
    isPermanentDeleteConfirmOpen, setIsPermanentDeleteConfirmOpen,
    isImportNoteModalOpen, setIsImportNoteModalOpen,
    isExportNoteModalOpen, setIsExportNoteModalOpen,
    newName, setNewName, renameProjectId, setRenameProjectId,
    duplicateName, setDuplicateName,
    itemToDelete, 
    createDialogOpen, setCreateDialogOpen,
    createDialogView, setCreateDialogView,
    editDialogNote, setEditDialogNote,
    tableDeleteDoc, setTableDeleteDoc,
    executeDuplicate, confirmPermanentDelete,
    handleEdgeUpdate: handleEdgeUpdate2,
    handleEdgeFlip: handleEdgeFlip2,
    breadcrumbLabel,
    refreshTeamScope,
    flushPendingSaves,
    teamScopeVersion,
    isTeamScopeRefreshing,
  } = useWorkspace();
  // Settled, not live: re-rendering the whole layout on every drag frame made dragging slow.
  const { nodes, edges } = useSettledERDCanvas();
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [globalSearchResults, setGlobalSearchResults] = useState<any[]>([]);
  const [isGlobalSearchLoading, setIsGlobalSearchLoading] = useState(false);
  const [selectableProjects, setSelectableProjects] = useState<any[]>([]);
  const isSuperAdmin = Boolean(user?.isSuperAdmin || user?.is_super_admin);
  const ssoPortalUrl = user?.isSso ? (user.ssoPortalUrl ?? user.sso_portal_url) : null;
  useEffect(() => { setCloudPricingPortal(ssoPortalUrl); }, [ssoPortalUrl]);
  const clearUnavailableTeamScope = useCallback(() => {
    setGlobalSearchQuery('');
    setGlobalSearchResults([]);
    setSelectableProjects([]);
    setRightPanelMode('closed');
    // Preserve the draft without delaying the removal of revoked content.
    void flushPendingSaves().catch(() => {});
    void refreshTeamScope();
  }, [flushPendingSaves, refreshTeamScope, setRightPanelMode]);
  const teamState = useTeams(isGuest, Boolean(user?.isSso), clearUnavailableTeamScope);
  const [isDbConnectOpen, setIsDbConnectOpen] = useState(false);
  const isCloudFeatureLocked = cloudFeatureLock(user, teamState.activeTeam, teamState.activeTeamId, teamState.isAvailable);
  const createFileTypes = FILE_TYPES
    .filter((type) => type.value !== 'db-client' || isInstalledApp())
    .map((type) => ({ ...type, locked: type.value !== 'db-client' && isCloudFeatureLocked(type.capability) }));
  useEffect(() => {
    // Guest Mode reads its local Projects; an empty list here made every new file create another "General" (BUG-134).
    let cancelled = false;
    void loadSelectableProjects(isGuest).then(list => { if (!cancelled) setSelectableProjects(list ?? []); });
    return () => { cancelled = true; };
  }, [createDialogOpen, isGuest, isRenameDialogOpen, teamState.activeTeamId]);
  const teamSwitchInProgressRef = useRef(false);
  const handleTeamSelect = useCallback(async (teamId: string | null) => {
    if (teamSwitchInProgressRef.current || teamId === teamState.activeTeamId) return;
    teamSwitchInProgressRef.current = true;
    try {
      await flushWorkspaceChanges(flushPendingSaves, syncDrafts, { type: view, id: currentActiveId, uid: activeFileUid });
      teamState.selectTeam(teamId);
      setGlobalSearchQuery('');
      setGlobalSearchResults([]);
      setRightPanelMode('closed');
      await refreshTeamScope();
    } catch {
      toast.error('Could not switch workspaces. Check that your changes are saved and retry.');
    } finally {
      teamSwitchInProgressRef.current = false;
    }
  }, [activeFileUid, currentActiveId, flushPendingSaves, refreshTeamScope, setRightPanelMode, syncDrafts, teamState.activeTeamId, teamState.selectTeam, view]);
  const handleTeamCreate = useCallback(async (input: { name: string }) => {
    await flushWorkspaceChanges(flushPendingSaves, syncDrafts, { type: view, id: currentActiveId, uid: activeFileUid });
    return teamState.createTeam(input);
  }, [activeFileUid, currentActiveId, flushPendingSaves, syncDrafts, teamState.createTeam, view]);
  const handleTeamManage = useCallback((team: TeamSummary) => {
    if (team.manageUrl) {
      window.location.assign(team.manageUrl);
      return;
    }
    navigate(`/teams/${team.id}`);
  }, [navigate]);
  const handleTeamCreated = useCallback(async (team: TeamSummary) => {
    await refreshTeamScope();
    navigate(`/teams/${team.id}`);
  }, [navigate, refreshTeamScope]);
  const isDbClientRoute = location.pathname === '/table/db-client'
    || location.pathname.startsWith('/db-client/')
    || (location.pathname.startsWith('/diagrams/') && searchParams.get('feature') === 'db-client');
  const isFeatureRoute = isDbClientRoute || /^\/(table\/(erd|notes|drawings|flowchart)|(notes|diagrams|drawings|flowcharts)\/)/.test(location.pathname);
  useEffect(() => {
    const query = globalSearchQuery.trim();
    if (query.length < 2) {
      setGlobalSearchResults([]);
      setIsGlobalSearchLoading(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setIsGlobalSearchLoading(true);
      try {
        if (isGuest) {
          const term = query.toLowerCase();
          const projectMap = new Map(projects.map((project: any) => [String(project.id), project]));
          const localDocs = [
            ...diagrams.filter((item: any) => (item.source_type ?? item.sourceType) !== 'production_db').map((item: any) => ({
              ...item,
              type: 'erd',
              name: item.name,
            })),
            ...notes.map((item: any) => ({ ...item, type: 'notes', name: item.title })),
            ...drawings.map((item: any) => ({ ...item, type: 'drawings', name: item.title })),
            ...flowcharts.map((item: any) => ({ ...item, type: 'flowchart', name: item.title })),
          ];
          const results = [
            ...projects.filter((item: any) => item.name?.toLowerCase().includes(term)).map((item: any) => ({ ...item, type: 'workspace' })),
            ...localDocs
              .filter((item: any) => item.name?.toLowerCase().includes(term))
              .map((item: any) => ({ ...item, workspace: projectMap.get(String(item.project_id)) })),
          ].slice(0, 20);
          if (!cancelled) setGlobalSearchResults(results);
          return;
        }

        const response = await apiFetch(`/api/search?q=${encodeURIComponent(query)}`);
        const json = response.ok ? await response.json() : { data: [] };
        if (!cancelled) setGlobalSearchResults(Array.isArray(json.data) ? json.data : []);
      } catch {
        if (!cancelled) setGlobalSearchResults([]);
      } finally {
        if (!cancelled) setIsGlobalSearchLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [globalSearchQuery, isGuest, projects, diagrams, notes, drawings, flowcharts]);

  const openGlobalSearchResult = useCallback((result: any) => {
    setGlobalSearchQuery('');
    if (result.type === 'workspace') {
      handleViewChange('erd', true, result.uid ?? result.id);
      return;
    }
    const id = result.uid ?? result.id;
    const routes: Record<string, string> = {
      erd: `/diagrams/${id}`,
      'db-client': `/db-client/${id}`,
      notes: `/notes/${id}`,
      drawings: `/drawings/${id}`,
      flowchart: `/flowcharts/${id}`,
    };
    const route = routes[result.type];
    if (route) navigate(route);
  }, [handleViewChange, navigate]);

  const activeDiagramIsProductionDb = isActiveDiagramContext
    && (activeDiagram?.source_type ?? activeDiagram?.sourceType) === 'production_db';
  // The creator, a Team Manager and a Project Editor change the content, rename and import; sharing and history restore stay with the creator, like delete (DATA-004, COL-004).
  // A Project creator a Manager limited reads their own files as Viewer or Commenter, so those actions go too (COL-007).
  const canEditActiveDocument = !isReadOnlyFile(activeDocument);
  const canDeleteActiveDocument = isFileCreator(activeDocument, user?.id, isGuest) && canEditActiveDocument;
  const canManageActiveDocument = canDeleteActiveDocument;
  const activeFileRole = getFileAccessRole(activeDocument);
  const documentToDelete = tableDeleteDoc ?? activeDocument;
  const deletingDbClient = (documentToDelete?.source_type ?? documentToDelete?.sourceType) === 'production_db';
  // ─── Build entity context text from workspace data ───
  const entityContextText = useMemo(() => {
    const ctx = entityContext;
    if (!ctx) return null;

    switch (ctx.entityType) {
      case 'note':
        if (!activeNote) return null;
        return buildEntityContextText('note', {
          title: activeNote.title,
          content: getMarkdownFromHtml(String(activeNote.content || '')),
        });

      case 'diagram':
        if (!activeDiagram) return null;
        // Only the AI chat panel reads this; building it walks every node and edge on each drag frame.
        if (rightPanelMode !== 'chat') return null;
        const diagramContext = buildEntityContextText('diagram', {
          title: activeDiagram.name,
          nodes: nodes as any[],
          edges: edges as any[],
        });
        if ((activeDiagram.source_type ?? activeDiagram.sourceType) !== 'production_db') return diagramContext;
        return `[Current feature: DB Client]\nSource: live production database metadata\nCurrent tab: ${searchParams.get('tab') || 'data'}\n\n${diagramContext || ''}`;

      case 'flowchart':
        if (!activeFlowchart) return null;
        let flowchartNodes: any[] = [];
        let flowchartEdges: any[] = [];
        try {
          const parsed = JSON.parse(activeFlowchart.data || '{}');
          flowchartNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
          flowchartEdges = Array.isArray(parsed.edges) ? parsed.edges : [];
        } catch {
          // An unreadable flowchart is described to the AI as empty, not as a sample.
        }
        return buildEntityContextText('flowchart', {
          title: activeFlowchart.title,
          nodes: flowchartNodes,
          edges: flowchartEdges,
        });

      case 'drawing':
        if (!activeDrawing) return null;
        return buildEntityContextText('drawing', {
          title: activeDrawing.title,
        });

      default:
        return null;
    }
  }, [entityContext, activeNote, activeDiagram, activeFlowchart, activeDrawing, nodes, edges, searchParams, rightPanelMode]);

  const isActiveDbClient = entityContext?.entityType === 'dbClient' || (isActiveDiagramContext
    && (activeDiagram?.source_type ?? activeDiagram?.sourceType) === 'production_db');
  const showAIChat = useMemo(() => {
    const cloudAiIncluded = !user?.isSso || teamState.activeTeam?.capabilities?.ai_assistant === true;
    if (!cloudAiIncluded || entityContext === null || isPublicView || !canEditActiveDocument || entityContext.entityType === 'drawing') return false;
    if (isActiveDbClient) return true;
    const resolvedTab = searchParams.get('tab') || 'erd';
    return resolvedTab === 'erd';
  }, [entityContext, isPublicView, canEditActiveDocument, isActiveDbClient, searchParams, teamState.activeTeam, user?.isSso]);

  // Derive project_id from the active entity. Discussions and Comments use the
  // same Project boundary for Cloud and licensed Self-host Teams.
  const activeProjectId = useMemo<string | number | null>(() => {
    const ent = entityContext?.entityType === 'dbClient' ? activeDbClient : activeNote || activeDiagram || activeFlowchart || activeDrawing;
    return ent?.project_id ?? ent?.projectId ?? null;
  }, [entityContext, activeDbClient, activeNote, activeDiagram, activeFlowchart, activeDrawing]);

  const discussionFileContext = useMemo(() => {
    if (isPublicView || isGuest || !entityContext || !activeFileName || isActiveDbClient) return null;
    const featureType: CollaborationFeatureType | null = entityContext.entityType === 'diagram'
      ? 'diagram'
      : entityContext.entityType === 'note'
        ? 'note'
        : entityContext.entityType === 'drawing'
          ? 'drawing'
          : entityContext.entityType === 'flowchart'
            ? 'flowchart'
            : null;
    const fileId = activeFileUid || currentActiveId || entityContext.entityUid;
    return featureType && fileId ? { featureType, fileId: String(fileId), label: activeFileName } : null;
  }, [activeFileName, activeFileUid, currentActiveId, entityContext, isActiveDbClient, isGuest, isPublicView]);

  const discussionProject = projects.find((project) => String(project.id) === String(activeProjectId));
  const discussionProjectTeamId = discussionProject?.team_id ?? discussionProject?.teamId;
  const discussionTeamId = discussionFileContext && !isPublicView && !isGuest
    && discussionProjectTeamId && String(discussionProjectTeamId) === String(teamState.activeTeamId)
    ? String(teamState.activeTeamId)
    : undefined;
  const discussionAnchorContext = useMemo(() => {
    if (selectedEdgeId && edges.some((edge) => edge.id === selectedEdgeId)) {
      return { type: 'relationship' as const, id: selectedEdgeId };
    }
    if (selectedNodeId && nodes.some((node) => node.id === selectedNodeId)) {
      return { type: 'table' as const, id: selectedNodeId };
    }
    return null;
  }, [edges, nodes, selectedEdgeId, selectedNodeId]);
  const handleDiscussionAnchorSelected = useCallback((type: 'general' | 'table' | 'relationship', id: string | null) => {
    window.dispatchEvent(new CustomEvent('erd-discussion-anchor-selected', { detail: { type, id } }));
  }, []);
  const handleDiscussionContextSelected = useCallback((context: CollaborationContext) => {
    if (!discussionFileContext) return;
    const sameFile = context.featureType === discussionFileContext.featureType && String(context.fileId) === discussionFileContext.fileId;
    if (sameFile) {
      if (context.featureType === 'diagram' && context.anchorType !== 'general' && context.anchorId) {
        handleDiscussionAnchorSelected(context.anchorType as 'table' | 'relationship', context.anchorId);
      }
      if (context.featureType === 'flowchart' && context.anchorType === 'shape' && context.anchorId) {
        window.dispatchEvent(new CustomEvent('flowchart-comment-anchor-selected', { detail: { fileId: discussionFileContext.fileId, id: context.anchorId } }));
      }
      return;
    }
    const collections: Record<string, any[]> = {
      diagram: diagrams,
      note: notes,
      drawing: drawings,
      flowchart: flowcharts,
    };
    const item = collections[context.featureType]?.find((candidate) => String(candidate.uid ?? candidate.id) === String(context.fileId) || String(candidate.id) === String(context.fileId));
    if (!item) return;
    const routePrefix: Record<string, string> = { diagram: '/diagrams', note: '/notes', drawing: '/drawings', flowchart: '/flowcharts' };
    navigate(`${routePrefix[context.featureType]}/${item.uid ?? item.id}`);
    if (context.featureType === 'diagram' && context.anchorType !== 'general' && context.anchorId) {
      window.setTimeout(() => handleDiscussionAnchorSelected(context.anchorType as 'table' | 'relationship', context.anchorId), 0);
    }
  }, [diagrams, discussionFileContext, flowcharts, handleDiscussionAnchorSelected, navigate, notes, drawings]);
  const noteAnchorPreview = useCallback((anchorId: string) => noteAnchorText(activeNote?.content, anchorId), [activeNote?.content]);
  const discussionPanel = activeProjectId && discussionFileContext && discussionTeamId ? (
    <DiscussionsPanel
      key={`${discussionTeamId}:${activeProjectId}:${discussionFileContext.featureType}:${discussionFileContext.fileId}`}
      projectId={String(activeProjectId)}
      teamId={discussionTeamId}
      userId={user?.id ? String(user.id) : undefined}
      userName={user?.name || user?.email}
      fileContext={discussionFileContext}
      anchorContext={discussionAnchorContext}
      readOnly={activeFileRole === 'viewer'}
      onContextSelected={handleDiscussionContextSelected}
      anchorPreview={discussionFileContext.featureType === 'note' ? noteAnchorPreview : undefined}
    />
  ) : null;

  // ── Persist Tauri window size/position (handled by tauri-plugin-window-state) ──

  // ── Update browser tab title (route-aware) ──
  useEffect(() => {
    document.title = getAppPageTitle({
      pathname: location.pathname,
      activeFileName,
      breadcrumbLabel,
      featureLabel,
      searchFeature: searchParams.get('feature'),
    });
  }, [activeFileName, featureLabel, breadcrumbLabel, location.pathname, searchParams]);

  // ── Desktop-only keyboard shortcut: CMD+, (macOS) / CTRL+, (Win/Linux) → open Settings
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isTauri = !!(window as any).__TAURI__ || !!(window as any).__TAURI_INTERNALS__;
    if (!isTauri) return;

    const handleKeydown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const isMac = navigator.platform.toLowerCase().includes('mac');
      const accel = isMac ? e.metaKey : e.ctrlKey;
      if (accel && e.key === ',') {
        e.preventDefault();
        setIsSettingsOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeydown);
    return () => window.removeEventListener('keydown', handleKeydown);
  }, [setIsSettingsOpen]);

  const rightPanelOpen = isRightPanelAvailable(rightPanelMode, {
    aiChat: showAIChat,
    history: Boolean(historyEntityType && entityContext),
    repository: isActiveDiagramContext && !activeDiagramIsProductionDb,
  });

  // The AI Assistant toggle sits in the header and Cmd/Ctrl+J opens or closes its drawer (ERD-004).
  const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
  const aiShortcut = useMemo(() => ({ label: isMac ? '⌘J' : 'Ctrl+J', ariaKeyShortcuts: isMac ? 'Meta+J' : 'Control+J' }), [isMac]);
  const [aiAnswering, setAIAnswering] = useState(false);
  const toggleAIChat = useCallback(() => setRightPanelMode(rightPanelMode === 'chat' ? 'closed' : 'chat'), [rightPanelMode, setRightPanelMode]);
  // A file that is still loading counts as editable, so the toggle waits for it; otherwise a read-only file flashes it on load.
  const showAIToggle = showAIChat && (Boolean(activeDocument) || isActiveDbClient || rightPanelMode === 'chat');
  useEffect(() => {
    if (!showAIToggle) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!modifier || event.shiftKey || event.altKey || event.isComposing || event.defaultPrevented || event.key.toLowerCase() !== 'j') return;
      event.preventDefault();
      toggleAIChat();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAIToggle, toggleAIChat, isMac]);

  const handleSidebarViewChange = useCallback((...args: Parameters<typeof handleViewChange>) => {
    if (rightPanelMode === 'repository') {
      closeRepositoryPreview();
      setRightPanelMode('closed');
    }
    return handleViewChange(...args);
  }, [handleViewChange, rightPanelMode, setRightPanelMode]);

  // ── Auto-close right panel when leaving file pages ──
  useEffect(() => {
    if (!entityContext || (rightPanelMode === 'chat' && !showAIChat)) {
      setRightPanelMode('closed');
    }
  }, [entityContext, rightPanelMode, showAIChat, setRightPanelMode]);

  useEffect(() => {
    if (rightPanelMode === 'repository' && (!isActiveDiagramContext || activeDiagramIsProductionDb)) {
      setRightPanelMode('closed');
    }
  }, [rightPanelMode, isActiveDiagramContext, activeDiagramIsProductionDb, setRightPanelMode]);

  // Desktop and CLI have one user, so they hide the bell (NOT-001 decision).
  const showNotificationBell = Boolean(user && !isGuest && !isPublicView && !isInstalledApp());

  return (
    <>
      {!isOnline && !isPublicView && <OfflineOverlay />}

      {!isPublicView && (
        <AppSidebar
          globalSearchResults={globalSearchResults}
          isGlobalSearchLoading={isGlobalSearchLoading}
          onGlobalSearchResultSelect={openGlobalSearchResult}
          projects={projects}
          onViewChange={handleSidebarViewChange}
          onProjectCreate={handleSidebarProjectCreate}
          onProjectUpdate={handleSidebarProjectUpdate}
          onProjectDelete={handleSidebarProjectDelete}
          onLogout={handleLogout}
          selectedWorkspaceUid={selectedWorkspaceUid}
          globalSearchQuery={globalSearchQuery}
          onGlobalSearchChange={setGlobalSearchQuery}
          user={user}
          isOnline={isOnline}
          isProjectsLoading={isProjectsLoading}
          onOpenFeedback={() => setIsFeedbackOpen(true)}
          teams={teamState.teams}
          lockedTeams={teamState.lockedTeams}
          lockedTeamNotice={teamState.lockedNotice}
          onLockedTeamNoticeChange={teamState.showLockedNotice}
          teamsAvailable={teamState.isAvailable}
          licenseRequired={teamState.licenseRequired}
          activeTeamId={teamState.activeTeamId}
          onTeamsRefresh={() => { void teamState.fetchTeams(); }}
          onTeamSelect={handleTeamSelect}
          onTeamManage={handleTeamManage}
          onTeamCreate={handleTeamCreate}
          onTeamCreated={handleTeamCreated}
          onOpenLicenseSettings={() => { setSettingsTab('license'); setIsSettingsOpen(true); }}
          ssoPortalUrl={user?.isSso ? (user.ssoPortalUrl ?? user.sso_portal_url) : null}
          notificationBell={showNotificationBell
            ? <NotificationBell placement="sidebar" activeTeamId={teamState.activeTeamId} onSelectWorkspace={handleTeamSelect} />
            : undefined}
        />
      )}

      <ProjectTabsContext.Provider value={tabsTarget}><SidebarInset className={cn(
        isPublicView ? "w-full" : "",
      )}>
        <FileSessionContext.Provider value={session?.scope ?? null}><MainHeader
          tabsRef={setTabsTarget}
          documentPath={session ? paneUrl(session.file).split('?')[0] : undefined}
          featureLabel={featureLabel}
          activeProjectName={entityContext?.entityType === 'dbClient' ? activeDbClient?.project?.name : activeProjectName}
          activeFileName={entityContext?.entityType === 'dbClient' ? breadcrumbLabel || '' : activeFileName}
          view={view}
          hasActiveItem={isPublicView ? true : hasActiveItem}
          syncError={syncError}
          isSyncing={isSyncing}
          isLocalSaving={isLocalSaving}
          isRefreshing={isRefreshing}
          hasPendingSyncs={hasPendingSyncs}
          onSave={syncDrafts}
          activeFileUid={activeFileUid}
          activeFileId={currentActiveId}
          initialShareSettings={initialShareSettings}
          isPublicView={isPublicView}
          onSettingsSaved={handleHeaderSettingsSaved}
          isOnline={isOnline}
          updatedAt={activeDocument?.updated_at}
          onDelete={canDeleteActiveDocument ? handleHeaderDelete : undefined}
          onRename={canEditActiveDocument ? handleHeaderRename : undefined}
          canManage={canManageActiveDocument}
          onRefresh={refreshActiveDocument}
          onExportAll={activeDiagramIsProductionDb ? undefined : () => setIsExportAllOpen(true)}
          onExportSQL={handleHeaderExportSQL}
          onExportImage={handleHeaderExportImage}
          onExportMarkdown={handleExportMarkdown}
          onCopyMarkdown={handleCopyMarkdown}
          onImportMarkdown={canEditActiveDocument ? handleImportMarkdown : undefined}
          onDuplicate={handleDuplicate}
          isGuest={isGuest}
          breadcrumbLabel={breadcrumbLabel}
          noteContent={activeNote?.content}
          historyAvailable={Boolean(historyEntityType)}
          discussionPanel={session ? <span ref={setDiscussionTarget} className="contents" /> : discussionPanel}
          notificationBell={showNotificationBell
            ? <NotificationBell placement="header" activeTeamId={teamState.activeTeamId} onSelectWorkspace={handleTeamSelect} />
            : undefined}
          aiAssistant={showAIToggle ? { open: rightPanelMode === 'chat', answering: aiAnswering, onToggle: toggleAIChat, shortcut: aiShortcut } : undefined}
        /></FileSessionContext.Provider>

        <div className="relative flex flex-1 flex-col gap-4 p-4 pt-4 min-h-0 overflow-hidden" style={{ isolation: 'isolate' } as React.CSSProperties}>
          {isTeamScopeRefreshing ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border bg-muted/10" role="status" aria-live="polite">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
              <p className="mt-4 text-sm font-medium text-muted-foreground">Loading workspace…</p>
            </div>
          ) : (
            <FileWorkspace root={root} mainAI={mainAI} teamState={teamState} discussionTarget={discussionTarget} onFocusedSession={onFocusedSession} paneAIRef={paneAIRef}><Outlet key={teamScopeVersion} context={teamState} /></FileWorkspace>
          )}
        </div>

        <ImportNoteModal
          isOpen={isImportNoteModalOpen}
          onClose={() => setIsImportNoteModalOpen(false)}
          onImport={executeImportMarkdown}
        />

        <ExportNoteModal
          isOpen={isExportNoteModalOpen}
          onClose={() => setIsExportNoteModalOpen(false)}
          onExport={(format, options, pageSize) => {
            if (activeNote) {
              if (format === 'markdown') {
                executeExportMarkdown();
              } else if (format === 'pdf') {
                NoteExporter.exportToPDF(activeNote, options, pageSize, activeProjectName || undefined);
              } else if (format === 'print') {
                NoteExporter.printNote(activeNote, options, activeProjectName || undefined);
              } else if (format === 'word') {
                NoteExporter.exportToWord(activeNote, options, activeProjectName || undefined);
              }
            }
          }}
        />

        <FeedbackDialog
          open={isFeedbackOpen}
          onOpenChange={setIsFeedbackOpen}
          isCloud={Boolean(user?.isSso)}
        />

        {user?.isSso && teamState.activeTeamId && !isPublicView && <TrialSurveyPanel teamId={teamState.activeTeamId} />}

        {!isPublicView && <McpApprovalPrompt />}

        <MoveToTrashAlert
          isOpen={isPermanentDeleteConfirmOpen}
          onOpenChange={setIsPermanentDeleteConfirmOpen}
          mode="permanent-delete"
          itemType={itemToDelete?.type || ''}
          activeDocument={itemToDelete}
          onConfirm={confirmPermanentDelete}
          onAfterDelete={undefined}
        />

        {!isPublicView && (
          <RenameDocumentDialog
            isOpen={isRenameDialogOpen}
            onOpenChange={(open) => { setIsRenameDialogOpen(open); if (!open) setEditDialogNote(null); }}
            view={view}
            activeDocument={editDialogNote ?? activeDocument}
            canMoveProject={isFileCreator(editDialogNote ?? activeDocument, user?.id, isGuest)}
            newName={newName}
            setNewName={setNewName}
            projects={selectableProjects}
            requireProject
            selectedProjectId={renameProjectId}
            setSelectedProjectId={setRenameProjectId}
            updateDiagram={updateDiagram}
            updateNote={updateNote}
            updateDrawing={updateDrawing}
            updateFlowchart={updateFlowchart}
            onMoveDiagramToProject={moveDiagramToProject}
            onMoveNoteToProject={moveNoteToProject}
            onMoveDrawingToProject={moveDrawingToProject}
            onMoveFlowchartToProject={moveFlowchartToProject}
            onRenameSuccess={undefined}
          />
        )}

        {!isPublicView && (
          <RenameDocumentDialog
            isOpen={createDialogOpen}
            onOpenChange={(open) => { setCreateDialogOpen(open); }}
            mode="create"
            view={createDialogView}
            activeDocument={null}
            newName={newName}
            setNewName={setNewName}
            projects={selectableProjects}
            requireProject
            defaultProjectName="General"
            selectedProjectId={renameProjectId}
            setSelectedProjectId={setRenameProjectId}
            onProjectCreate={async (name) => {
              const { project } = await findOrCreateProject(name, {
                load: () => loadSelectableProjects(isGuest),
                fallback: selectableProjects,
                create: handleSidebarProjectCreate,
              });
              if (project) {
                setSelectableProjects((current) => [
                  project,
                  ...current.filter((item) => String(item.id) !== String(project.id)),
                ]);
              }
              return project;
            }}
            fileTypes={createFileTypes}
            onViewChange={setCreateDialogView}
            onViewPlans={() => openCloudPricing(ssoPortalUrl)}
            onOpenDbConnections={() => setIsDbConnectOpen(true)}
            onCreate={(title, projectId) => {
              const viewCb = createDialogView;
              return createInFilePane(projectId, async options => {
                if (viewCb === 'notes') return handleSidebarNoteCreate(title, projectId, options);
                if (viewCb === 'erd') return handleSidebarDiagramCreate(title, projectId, options);
                if (viewCb === 'drawings') return handleSidebarDrawingCreate(title, projectId, options);
                if (viewCb === 'flowchart') return handleSidebarFlowchartCreate(title, projectId, options);
                return null;
              }, record => viewCb === 'notes' || viewCb === 'erd' || viewCb === 'drawings' || viewCb === 'flowchart'
                ? createdPaneFile(viewCb, record, projectId ?? '') : null);
            }}
            onRenameSuccess={undefined}
          />
        )}

        {isInstalledApp() && (
          <DBConnectPanel
            open={isDbConnectOpen}
            onOpenChange={setIsDbConnectOpen}
            projects={projects}
            defaultProjectId={projects.find((project: any) => project.uid === selectedWorkspaceUid)?.id?.toString() ?? null}
            onImportComplete={(uid) => navigate(`/db-client/${uid}`)}
          />
        )}

        <MoveToTrashAlert
          isOpen={isMoveToTrashAlertOpen}
          onOpenChange={(open) => { setIsMoveToTrashAlertOpen(open); if (!open) setTableDeleteDoc(null); }}
          activeDocument={documentToDelete}
          view={view}
          deleteDiagram={deleteDiagram}
          deleteNote={deleteNote}
          deleteDrawing={deleteDrawing}
          deleteFlowchart={deleteFlowchart}
          fetchTrash={fetchTrash}
          onAfterDelete={() => {
            setTableDeleteDoc(null);
            if (deletingDbClient) navigate('/table/db-client', { replace: true });
            else void handleViewChange(view, true);
            setTableLoadingState('loading');
            triggerTableRefresh();
          }}
        />

        {!isPublicView && (
          <RelationshipPropertiesModal
            isOpen={shouldOpenRelationshipModal({
              selectedEdgeId,
              entityType: entityContext?.entityType,
              canEditActiveDocument,
              activeDiagramIsProductionDb,
            })}
            onOpenChange={(open) => { if (!open) setSelectedEdgeId(null); }}
            selectedEdge={edges.find(e => e.id === selectedEdgeId) || null}
            nodes={nodes}
            handleEdgeUpdate={handleEdgeUpdate2}
            handleEdgeFlip={handleEdgeFlip2}
            deleteEdge={deleteEdge}
            moveOnly={activeDiagramIsProductionDb}
            readOnly={!canEditActiveDocument}
          />
        )}

        <DeleteEntityAlert
          isOpen={isDeleteAlertOpen}
          onOpenChange={setIsDeleteAlertOpen}
          selectedEntity={selectedEntity}
          deleteEntity={deleteEntity}
          setSelectedNodeId={setSelectedNodeId}
        />

        <DuplicateDocumentDialog
          isOpen={isDuplicateDialogOpen}
          onOpenChange={setIsDuplicateDialogOpen}
          view={view}
          duplicateName={duplicateName}
          setDuplicateName={setDuplicateName}
          executeDuplicate={executeDuplicate}
          isRefreshing={isRefreshing}
        />

        {view === 'erd' && (
          <>
            <ExportAllDialog
              open={isExportAllOpen}
              onOpenChange={setIsExportAllOpen}
              nodes={nodes}
              edges={edges}
              fileName={activeFileName || 'Untitled'}
            />
            <ImportSQLModal
              isOpen={isImportModalOpen}
              onOpenChange={setIsImportModalOpen}
              nodes={nodes}
              edges={edges}
              setNodes={setNodes}
              setEdges={setEdges}
              activeDiagramId={activeDiagramId}
              takeSnapshot={takeSnapshot}
              saveDiagram={saveDiagram}
              triggerDebouncedSync={triggerDebouncedSync}
              broadcastMessage={broadcastMessage}
              setIsLocalSaving={setIsLocalSaving}
              viewportRef={viewportRef}
              lastLoadedDiagramIdRef={lastLoadedDiagramIdRef}
            />
          </>
        )}

        {/* Right panel with tabs — sticky right sidebar */}
        {(rightPanelOpen || showAIChat) && (
          <RightChatSidebar open={rightPanelOpen}>
            {rightPanelMode === 'repository' && entityContext?.entityType === 'diagram' ? (
              <RepositoryPanel
                key={entityContext.entityUid}
                diagramUid={entityContext.entityUid}
                nodes={nodes}
                edges={edges}
                onClose={() => setRightPanelMode('closed')}
              />
            ) : rightPanelMode === 'history' && historyEntityType && entityContext ? (
              <VersionHistoryPanel
                key={`${historyEntityType}:${entityContext.entityUid}`}
                entityType={historyEntityType}
                entityUid={entityContext.entityUid}
                documentTitle={activeFileName || 'Untitled'}
                onClose={() => setRightPanelMode('closed')}
                onRestored={refreshActiveDocument}
                canRestore={canManageActiveDocument}
              />
            ) : null}
            {/* Mounted while the drawer is closed or shows another panel, so the open conversation and a reply in progress survive (BUG-050). */}
            {showAIChat && (
              <div hidden={rightPanelMode !== 'chat'} className="contents">
                <AIChatPanel
                  onAnsweringChange={setAIAnswering}
                  onClose={() => setRightPanelMode('closed')}
                  entityType={entityContext!.entityType}
                  entityUid={entityContext!.entityUid}
                  entityTitle={entityContext!.entityType === 'dbClient' ? activeDbClient?.name || breadcrumbLabel :
                               entityContext!.entityType === 'note' ? activeNote?.title :
                               entityContext!.entityType === 'diagram' ? activeDiagram?.name :
                               entityContext!.entityType === 'flowchart' ? activeFlowchart?.title : null}
                  entityContextText={entityContextText}
                  viewType={isActiveDbClient ? 'db-client' : undefined}
                  projectId={activeProjectId}
                  pendingPrompt={pendingPrompt}
                  onPromptUsed={clearPrompt}
                  pendingAction={pendingAction}
                  onClearPendingAction={clearPendingAction}
                  notes={notes}
                  diagrams={diagrams}
                  flowcharts={flowcharts}
                  drawings={drawings}
                  activeNoteContent={entityContext?.entityType === 'note' ? activeNote?.content : undefined}
                  getPaneAI={getPaneAI}
                />
              </div>
            )}
          </RightChatSidebar>
        )}

      </SidebarInset></ProjectTabsContext.Provider>
    </>
  );
}

// ── Root layout: providers wrap inner content ──

function FileSessionShell() {
  const root = useWorkspace();
  const defaultAI = useAIAction();
  const defaultCanvas = useSettledERDCanvas();
  const [session, setSession] = useState<FileSession | null>(null);
  const workspace = useMemo(() => session ? {
    ...session.workspace,
    setIsSettingsOpen: root.setIsSettingsOpen, setSettingsTab: root.setSettingsTab,
    refreshTeamScope: root.refreshTeamScope, teamScopeVersion: root.teamScopeVersion,
    isTeamScopeRefreshing: root.isTeamScopeRefreshing,
    flushPendingSaves: root.flushPendingSaves, handleLogout: root.handleLogout,
  } : root, [session, root]);
  const ai = useMemo(() => session ? { ...session.ai, rightPanelMode: defaultAI.rightPanelMode, setRightPanelMode: defaultAI.setRightPanelMode } : defaultAI, [session, defaultAI]);
  // Only the settled canvas is replaced here, for the layout's own panels. The live canvas is left to the
  // WorkspaceProvider: replacing it with the settled one froze a dragged table in the single-file view
  // until the drop, because the ERD route then received nodes that do not change while dragging.
  return <WorkspaceContext.Provider value={workspace}><AIActionScope value={ai}>
    <SettledERDCanvasProvider value={session?.canvas ?? defaultCanvas}>
      <AppLayoutInner root={root} session={session} mainAI={defaultAI} onFocusedSession={setSession} />
    </SettledERDCanvasProvider>
  </AIActionScope></WorkspaceContext.Provider>;
}

export function AppLayout() {
  const sidebar = useAutoCollapseSidebar();
  return (
    // The sidebar keeps its state when a second file opens beside the first: people fold it themselves
    // (ERD-007.4, owner's call D, 11 December 2026). It used to collapse to the icon rail and lock.
    <SidebarProvider
      open={sidebar.open}
      onOpenChange={sidebar.onOpenChange}
      className="h-svh overflow-hidden"
      style={{ "--sidebar-width": "17rem" } as React.CSSProperties}
    >
      <AIActionProvider>
        <FileSessionShell />
      </AIActionProvider>
    </SidebarProvider>
  );
}

export default AppLayout;
