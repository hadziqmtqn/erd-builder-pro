import React, { createContext, useContext } from 'react';
import { Node, Edge, OnNodesChange, OnEdgesChange, OnConnect } from '@xyflow/react';
import { BroadcastMessageType } from '../hooks/useBroadcastChannel';
import { Entity, AppView, Project } from '../types';
import type { FileAccessRole } from '@/lib/fileOwnership';
import type { FileLoadFailure } from '@/lib/file-load';
import type { FailedSaves } from '@/lib/failed-saves';
import type { FollowedWaitingEditRef } from '@/hooks/useWaitingTableEdit';
import type { OpenFileEdits } from '@/lib/open-file-edits';

export interface FlowchartExportHandler {
  exportAll: () => void;
  exportGroup: (group: string) => void;
  groups: string[];
}

// ──────────────────────────────────────────────────────
// Context type
// ──────────────────────────────────────────────────────
export interface WorkspaceContextValue {
  // Auth
  user: any;
  isGuest: boolean;
  handleLogout: () => void;

  // Derived view
  view: AppView;
  sidebarView: AppView;

  // Public
  isPublicView: boolean;
  /** True for a Team file owned by someone else: it opens read-only (DATA-004). */
  isReadOnlyFile: (file: any) => boolean;
  /** The signed-in user's Project-level role on a file, or null when it is not known yet (COL-004). */
  getFileAccessRole: (file: any) => FileAccessRole | null;
  publicData: any;

  // Data
  diagrams: any[];
  notes: any[];
  drawings: any[];
  flowcharts: any[];
  projects: any[];
  trashData: { diagrams: any[]; dbClients: any[]; notes: any[]; drawings: any[]; flowcharts: any[]; projects: any[]; retentionDays?: number };
  setNodes: (nodes: Node<Entity>[] | ((prev: Node<Entity>[]) => Node<Entity>[])) => void;
  setEdges: (edges: Edge[] | ((prev: Edge[]) => Edge[])) => void;

  // Active IDs
  activeDiagramId: any;
  setActiveDiagramId: (id: any) => void;
  activeNoteUid: string | null;
  setActiveNoteUid: (uid: string | null) => void;
  activeDrawingId: any;
  setActiveDrawingId: (id: any) => void;
  activeFlowchartId: any;
  setActiveFlowchartId: (id: any) => void;
  activeProjectId: any;
  setActiveProjectId: (id: any) => void;

  // Loading
  isProjectsLoading: boolean;
  isDiagramsLoading: boolean;
  isNotesLoading: boolean;
  isDrawingsLoading: boolean;
  isFlowchartsLoading: boolean;
  isNoteItemLoading: boolean;
  isDrawingItemLoading: boolean;
  /** Set while the file of this kind that was opened last could not be loaded; no file of this kind is active then. */
  noteLoadFailure: FileLoadFailure | null;
  drawingLoadFailure: FileLoadFailure | null;
  flowchartLoadFailure: FileLoadFailure | null;
  diagramLoadFailure: FileLoadFailure | null;
  isFlowchartItemLoading: boolean;
  isERDItemLoading: boolean;
  isLoading: boolean;
  isTrashLoading: boolean;
  isLocalSaving: boolean;
  isRefreshing: boolean;
  isSyncing: boolean;
  isOnline: boolean;

  // Search
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  fileSearchQuery: string;
  setFileSearchQuery: (q: string) => void;
  fileSearchRef: React.RefObject<HTMLInputElement | null>;

  // Pagination
  selectedWorkspaceUid: string | null;
  handleWorkspaceFilter: (uid: string | null) => void;

  // Computed
  activeDocument: any;
  activeNote: any;
  activeDiagram: any;
  activeDrawing: any;
  activeFlowchart: any;
  activeFileName: string;
  activeFileUid: string;
  activeProjectName: string;
  featureLabel: string;
  currentActiveId: any;

  // Navigation
  handleViewChange: (view: AppView, showTable?: boolean, workspaceUid?: string | null) => Promise<void>;
  handleNoteSelect: (uid: string, options?: { silent?: boolean; contentVersionAtStart?: number }) => Promise<void>;
  handleDiagramSelect: (id: any, setActiveDiagramId?: (id: any) => void, options?: { silent?: boolean }) => Promise<void>;
  handleDrawingSelect: (uid: string, options?: { silent?: boolean }) => Promise<void>;
  handleFlowchartSelect: (id: any, options?: { silent?: boolean }) => Promise<void>;
  refreshActiveDocument: (unwanted?: () => boolean) => Promise<void>;
  /** Shows the server's version of the open file and drops what was edited here; `refreshActiveDocument` keeps an edit. */
  replaceActiveDocument: () => Promise<void>;
  refreshTeamScope: () => Promise<void>;
  flushPendingSaves: () => Promise<void>;
  teamScopeVersion: number;
  isTeamScopeRefreshing: boolean;

  // Content
  handleNoteChange: (content: string) => void;
  cancelPendingNoteSaves: (uid?: string) => void;
  handleDrawingChange: (data: string) => void;
  handleFlowchartChange: (nodes: any[], edges: any[]) => void | Promise<unknown>;
  /** What this workspace's editor of an open Note or Flowchart shares with the autosave and the loader. */
  noteEdits: OpenFileEdits;
  flowchartEdits: OpenFileEdits;
  handleEntityUpdate: (entity: Entity, options?: { immediate?: boolean }) => Promise<void | boolean>;
  /** Saves what is stored with a relationship at once, like `handleEntityUpdate` with `immediate`. */
  handleRelationshipUpdate: (edgeId: string, data: Record<string, any>) => Promise<void | boolean>;
  waitingTableEditRef: FollowedWaitingEditRef;

  // Sidebar
  handleSidebarDiagramCreate: (title: string, projectId?: string | null, options?: { silent?: boolean }) => Promise<any>;
  handleSidebarNoteCreate: (title: string, projectId?: string | null, options?: { silent?: boolean }) => Promise<any>;
  handleSidebarDrawingCreate: (title: string, projectId?: string | null, options?: { silent?: boolean }) => Promise<any>;
  handleSidebarFlowchartCreate: (title: string, projectId?: string | null, options?: { silent?: boolean }) => Promise<any>;
  handleSidebarProjectCreate: (name: string) => Promise<Project | null>;
  handleSidebarProjectUpdate: (id: any, data: any) => Promise<void>;
  handleSidebarProjectDelete: (id: any) => Promise<true | string>;

  // Modals
  isRenameDialogOpen: boolean;
  setIsRenameDialogOpen: (open: boolean) => void;
  isDuplicateDialogOpen: boolean;
  setIsDuplicateDialogOpen: (open: boolean) => void;
  isImportModalOpen: boolean;
  setIsImportModalOpen: (open: boolean) => void;
  isPermanentDeleteConfirmOpen: boolean;
  setIsPermanentDeleteConfirmOpen: (open: boolean) => void;
  isImportNoteModalOpen: boolean;
  setIsImportNoteModalOpen: (open: boolean) => void;
  isExportNoteModalOpen: boolean;
  setIsExportNoteModalOpen: (open: boolean) => void;
  newName: string;
  setNewName: (n: string) => void;
  renameProjectId: string;
  setRenameProjectId: (id: string) => void;
  duplicateName: string;
  setDuplicateName: (n: string) => void;
  itemToDelete: any;
  setItemToDelete: (item: any) => void;
  createDialogOpen: boolean;
  setCreateDialogOpen: (open: boolean) => void;
  createDialogView: string;
  setCreateDialogView: (v: string) => void;
  editDialogNote: any;
  setEditDialogNote: (n: any) => void;

  // Settings Modal
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  settingsTab: string;
  setSettingsTab: (tab: string) => void;

  // Theme
  theme: 'light' | 'dark' | 'system';
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  resolvedTheme: 'light' | 'dark';

  // Header
  handleHeaderRename: () => void;
  handleHeaderSettingsSaved: () => void;
  handleHeaderExportImage: () => void;
  handleCopyMarkdown: () => void;
  handleImportMarkdown: () => void;
  executeImportMarkdown: (file: File) => Promise<void>;
  executeExportMarkdown: () => void;
  handleDuplicate: () => void;
  executeDuplicate: () => Promise<void>;

  // Document actions
  handleOpenEditDocument: (uid: string) => void;
  handleOpenCreateDocument: (v: string) => void;

  // ERD
  onNodesChange: OnNodesChange<Node<Entity>>;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  selectedNodeId: string | null;
  setSelectedNodeId: (id: string | null) => void;
  selectedEdgeId: string | null;
  setSelectedEdgeId: (id: string | null) => void;
  selectedEntity: any;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  addEntity: (center?: { x: number; y: number }) => string | void;
  /** Gives the id of the copy. */
  duplicateEntity: (id: string) => string | undefined;
  deleteEntity: (id: string) => void;
  deleteEdge: (id: string) => void;
  handleEdgeUpdate: (edgeId: string, update: string | { label?: string; data?: Record<string, any> }) => void;
  handleEdgeFlip: (edgeId: string) => void;
  handleNodeClick: any;
  handleNodeDoubleClick: any;
  handleEdgeClick: any;
  handlePaneClick: any;
  handleMove: any;
  handleOpenImportModal: () => void;
  handleWorkspaceExportSQL: any;
  handleWorkspaceExportImage: any;
  takeSnapshot: any;
  onNodeDragStop: any;
  onMoveEnd: any;

  // ERD session helpers (for ERDView's onReconnect validation)
  extractColumnIdFromHandle?: (handle?: string | null) => string | null;
  getRelationKey?: (edge: any) => string | null;
  dedupeEdgesByRelation?: (edges: any[]) => any[];

  // Refs
  viewportRef: any;
  lastLoadedDiagramIdRef: React.MutableRefObject<any>;

  // Sync
  syncDrafts: () => Promise<void>;
  triggerDebouncedSync: () => void;
  broadcastMessage: (type: BroadcastMessageType, entityType: string, id: string | number) => void;
  setIsLocalSaving: (v: boolean) => void;
  /** The edits of this workspace that the browser refused to store. */
  failedSaves: FailedSaves;
  hasPendingSyncs: boolean;
  syncError: boolean;
  isInstallable: boolean;
  installApp: () => void;

  // Trash
  handleTrashRestoreProject: (id: any) => Promise<void>;
  handleTrashRestoreDiagram: (id: any) => Promise<void>;
  handleTrashRestoreNote: (id: any) => Promise<void>;
  handleTrashRestoreDrawing: (id: any) => Promise<void>;
  handleTrashRestoreFlowchart: (id: any) => Promise<void>;
  handleTrashRestoreDbClient: (id: any) => Promise<void>;
  handleTrashProjectPermanentDelete: (id: any) => void;
  handleTrashDiagramPermanentDelete: (id: any) => void;
  handleTrashNotePermanentDelete: (id: any) => void;
  handleTrashDrawingPermanentDelete: (id: any) => void;
  handleTrashFlowchartPermanentDelete: (id: any) => void;
  handleTrashDbClientPermanentDelete: (id: any) => void;
  fetchTrash: () => Promise<void>;

  // Perm delete
  confirmPermanentDelete: () => Promise<boolean | string>;

  // CRUD
  saveDiagram: (
    nodes: Node<Entity>[],
    edges: Edge[],
    viewport: any,
    options?: { dbmlSource?: string | null }
  ) => Promise<void | boolean>;
  saveNote: (note: any) => Promise<boolean>;
  saveDrawing: (drawing: any) => Promise<boolean>;
  saveFlowchart: (flowchart: any) => Promise<boolean>;
  updateDiagram: any;
  updateNote: any;
  updateDrawing: any;
  updateFlowchart: any;
  moveDiagramToProject: (id: any, projectId: string | number | null, options?: { silent?: boolean }) => Promise<boolean | undefined>;
  moveNoteToProject: (id: any, projectId: string | number | null, options?: { silent?: boolean }) => Promise<boolean | undefined>;
  moveDrawingToProject: (id: any, projectId: string | number | null, options?: { silent?: boolean }) => Promise<boolean | undefined>;
  moveFlowchartToProject: (id: any, projectId: string | number | null, options?: { silent?: boolean }) => Promise<boolean | undefined>;
  deleteDiagram: any;
  deleteNote: any;
  deleteDrawing: any;
  deleteFlowchart: any;
  fetchProjects: any;
  fetchDiagrams: any;
  fetchNotes: any;
  fetchDrawings: any;
  fetchFlowcharts: any;

  // Counts
  notesTotal: number;
  diagramsTotal: number;
  drawingsTotal: number;
  flowchartsTotal: number;

  // Pagination
  tableSearchParams: URLSearchParams;
  setTableSearchParams: any;
  tablePage: number;
  triggerTableRefresh: () => void;
  tableLoadingState: 'idle' | 'loading';
  setTableLoadingState: (state: 'idle' | 'loading') => void;
  pendingErdDiffTrigger: number;
  triggerPendingErdDiff: () => void;

  // Page-specific breadcrumb (set by Page components like DashboardPage, NotesPage, etc.)
  breadcrumbLabel: string | null;
  setBreadcrumbLabel: (label: string | null) => void;

  // Flowchart SVG export handler (set by FlowchartView)
  flowchartExportHandler: FlowchartExportHandler | null;
  setFlowchartExportHandler: (handler: FlowchartExportHandler | null) => void;

  // Update
  hasUpdate: boolean;
  latestVersion: string | null;
  isCheckingUpdate: boolean;
  isDownloadingUpdate: boolean;
  checkForUpdates: () => void;
  downloadUpdate: () => void;
  /** True when web/CLI version check finds newer version (cross-platform). */
  isWebOutdated: boolean;
  /** Merged: hasUpdate (desktop) || isWebOutdated (web). Use for avatar dot badge. */
  showOutdatedBadge: boolean;
}

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}
