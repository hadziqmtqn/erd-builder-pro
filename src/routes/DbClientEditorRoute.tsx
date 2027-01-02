import { useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { ReactFlowProvider, useEdgesState, useNodesState, useReactFlow, type Edge, type Node } from '@xyflow/react';
import { toast } from 'sonner';
import { apiFetch, getAuthToken } from '@/lib/api';
import { autoLayoutERD } from '@/lib/autoLayoutERD';
import { alignErdHandles } from '@/lib/erd-geometry';
import { readSavedViewport } from '@/lib/erd-viewport';
import { loadFile, type FileLoadFailure } from '@/lib/file-load';
import { useGoToTable } from '@/lib/go-to-table';
import { canvasLayout, dbSchemaToCanvas } from '@/lib/db-client-schema';
import { saveDbClientLayout } from '@/lib/db-client-layout';
import { getSchemaCache, setSchemaCache } from '@/hooks/useDataViewerHelpers';
import { useImageExporter } from '@/hooks/useImageExporter';
import { useWorkspace } from '@/providers/WorkspaceProvider';
import { ERDView } from '@/components/views/ERDView';
import { FileLoadFailed } from '@/components/FileLoadFailed';
import { RelationshipPropertiesModal } from '@/components/modals/RelationshipPropertiesModal';
import { PageLoading } from '@/components/OpeningFile';
import { ProjectFileTabs } from '@/components/ProjectFileTabs';
import { DataViewer } from '@/components/db-connect/DataViewer';
import { DataQueryView } from '@/components/db-connect/DataQueryView';
import { DataViewerModeToolbar, type DataViewerMode } from '@/components/db-connect/DataViewerModeToolbar';
import type { Entity } from '@/types';

/** An imported database starts with this view; until its canvas is moved, every table is shown. */
const lastViewOf = (data: unknown) => {
  const view = readSavedViewport(data);
  return view && (view.x !== 0 || view.y !== 0 || view.zoom !== 1) ? view : null;
};

export function DbClientEditorRoute() {
  const { id } = useParams<{ id: string }>();
  return <ReactFlowProvider key={id}><DbClientEditor id={id} /></ReactFlowProvider>;
}

function DbClientEditor({ id }: { id?: string }) {
  const [params, setParams] = useSearchParams();
  const [client, setClient] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<FileLoadFailure['reason'] | null>(null);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [dbType, setDbType] = useState<string | null>(null);
  const [queryInitialTable, setQueryInitialTable] = useState<string | null>(null);
  const [queryOpenNonce, setQueryOpenNonce] = useState(0);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<Entity>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<any>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const viewportRef = useRef({ x: 0, y: 0, zoom: 1 });
  const clientRef = useRef<any>(null);
  const chosenViewRef = useRef<any>(null);
  const lastViewRef = useRef({ read: () => lastViewOf(clientRef.current?.data) });
  const layoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadIdRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const canvasSchemaRef = useRef<any[] | null>(null);
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const { getNodes } = useReactFlow<Node<Entity>>();
  const { handleExportImage } = useImageExporter();
  const { setBreadcrumbLabel, user } = useWorkspace();
  const { loadDbClientAgain } = useOutletContext<{ loadDbClientAgain: () => void }>();
  const requestedMode = params.get('tab');
  const mode: DataViewerMode = requestedMode === 'erd' || requestedMode === 'query' ? requestedMode : 'data';
  const mountedModesRef = useRef(new Set<DataViewerMode>(['data']));
  mountedModesRef.current.add(mode);
  const catalogId = Number(client?.catalog_id);
  clientRef.current = client;

  const setMode = useCallback((tab: DataViewerMode) => {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set('tab', tab);
      return next;
    }, { replace: true });
  }, [setParams]);
  const fileKey = client && `db-client:${client.uid}`;
  useGoToTable(fileKey, () => setMode('data'));

  const load = useCallback(async () => {
    if (!id) return;
    // A newer load (another file) supersedes this one; its late responses must not touch state.
    const loadId = ++loadIdRef.current;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    const token = getAuthToken();
    loadAbortRef.current = controller;
    const stale = () => loadIdRef.current !== loadId || controller.signal.aborted || getAuthToken() !== token;
    setLoading(true);
    const { file, failure: reason } = await loadFile<any>('db-clients', encodeURIComponent(id), { signal: controller.signal });
    if (stale()) return;
    // The DB Client on screen is not an authorization decision: after a logout/login a failed load closes it.
    setClient(file ?? null);
    setFailure(reason ?? null);
    setLoading(false);
    if (!file) return;
    setBreadcrumbLabel(file.name);
    if (!Number(file.catalog_id)) {
      setNodes([]);
      setEdges([]);
    }
  }, [id, user?.id, setBreadcrumbLabel, setEdges, setNodes]);

  useEffect(() => {
    if (loading || mode !== 'erd' || !catalogId) return;
    const controller = new AbortController();
    const token = getAuthToken();
    const stale = () => controller.signal.aborted || getAuthToken() !== token;
    setSchemaLoading(true);
    void (async () => {
      try {
        let schema = getSchemaCache(catalogId);
        if (!schema) {
          const response = await apiFetch(`/api/catalogs/${catalogId}/schema`, { method: 'POST', signal: controller.signal });
          schema = await response.json();
          if (stale()) return;
          if (!response.ok) throw new Error(schema.error || 'Failed to load database schema');
          setSchemaCache(catalogId, schema);
        }
        if (stale()) return;
        if (canvasSchemaRef.current === schema.schema) return;
        const layout = clientRef.current?.data;
        const canvas = dbSchemaToCanvas(schema.schema || [], layout);
        canvasSchemaRef.current = schema.schema;
        setNodes(canvas.nodes);
        setEdges(canvas.edges);
        setDbType(schema.dbType || null);
        if (layout?.viewport) viewportRef.current = layout.viewport;
      } catch (error) {
        if (!stale()) toast.error(error instanceof Error ? error.message : 'Failed to load database schema');
      } finally {
        if (!stale()) setSchemaLoading(false);
      }
    })();
    return () => controller.abort();
  }, [loading, mode, catalogId, user?.id, setEdges, setNodes]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(); });
    return () => { clearTimeout(timer); loadAbortRef.current?.abort(); loadIdRef.current += 1; setBreadcrumbLabel(null); };
  }, [load, setBreadcrumbLabel]);

  useEffect(() => {
    const openQuery = (event: Event) => {
      setQueryInitialTable((event as CustomEvent).detail?.table || null);
      setQueryOpenNonce(value => value + 1);
      setMode('query');
    };
    window.addEventListener('db-connect-open-query', openQuery);
    return () => window.removeEventListener('db-connect-open-query', openQuery);
  }, [setMode]);

  const saveLayout = useCallback(async (viewport = viewportRef.current, layoutNodes = getNodes(), layoutEdges: Edge[] = edgesRef.current) => {
    const currentClient = clientRef.current;
    if (!currentClient) return;
    const data = canvasLayout(layoutNodes, viewport, currentClient.data, layoutEdges);
    clientRef.current = { ...currentClient, data };
    setClient((current: any) => current ? { ...current, data } : current);
    await saveDbClientLayout(String(currentClient.uid || currentClient.id), data).catch(error => {
      toast.error(`ERD layout was not saved: ${error instanceof Error ? error.message : 'network error'}. Move a table to retry.`);
    });
  }, [getNodes]);

  const saveChosenView = useCallback(() => {
    const viewport = chosenViewRef.current ?? viewportRef.current;
    chosenViewRef.current = null;
    void saveLayout(viewport);
  }, [saveLayout]);

  const scheduleLayoutSave = useCallback(() => {
    if (layoutTimerRef.current) clearTimeout(layoutTimerRef.current);
    layoutTimerRef.current = setTimeout(() => {
      layoutTimerRef.current = null;
      saveChosenView();
    }, 300);
  }, [saveChosenView]);

  // Fit View tells its view before the canvas glides there. The save must not take a view from the middle of that glide.
  const handleCanvasMove = useCallback((event: any, viewport: any) => {
    viewportRef.current = viewport;
    if (event) chosenViewRef.current = null;
  }, []);
  const handleCanvasMoveEnd = useCallback((event: any, viewport: any) => {
    viewportRef.current = viewport;
    if (!event) return;
    chosenViewRef.current = viewport;
    scheduleLayoutSave();
  }, [scheduleLayoutSave]);

  useEffect(() => () => {
    if (!layoutTimerRef.current) return;
    clearTimeout(layoutTimerRef.current);
    layoutTimerRef.current = null;
    saveChosenView();
  }, [id, saveChosenView]);

  const handleAutoLayout = useCallback(() => {
    const nextNodes = autoLayoutERD(getNodes(), edgesRef.current);
    const nextEdges = alignErdHandles(nextNodes, edgesRef.current);
    setNodes(nextNodes);
    setEdges(nextEdges);
    void saveLayout(viewportRef.current, nextNodes, nextEdges);
  }, [getNodes, saveLayout, setNodes, setEdges]);

  const handleSchemaApplied = useCallback((nextNodes: Node<Entity>[], nextEdges: Edge[], schema: any) => {
    // The merged canvas already reflects this schema; revisiting ERD must not rebuild it from the cache.
    if (Array.isArray(schema?.schema)) canvasSchemaRef.current = schema.schema;
    void saveLayout(viewportRef.current, nextNodes, nextEdges);
  }, [saveLayout]);

  const handleEdgeFlip = useCallback((edgeId: string) => {
    const toggleSide = (handle?: string | null) => {
      if (!handle) return handle;
      if (handle.endsWith('-source')) return handle.replace(/-source$/, '-source-l');
      if (handle.endsWith('-source-l')) return handle.replace(/-source-l$/, '-source');
      if (handle.endsWith('-target')) return handle.replace(/-target$/, '-target-r');
      return handle.endsWith('-target-r') ? handle.replace(/-target-r$/, '-target') : handle;
    };
    const nextEdges = edges.map(edge => edge.id === edgeId ? {
      ...edge,
      sourceHandle: toggleSide(edge.sourceHandle),
      targetHandle: toggleSide(edge.targetHandle),
    } : edge);
    setEdges(nextEdges);
    void saveLayout(viewportRef.current, getNodes(), nextEdges);
  }, [edges, getNodes, saveLayout, setEdges]);

  if (loading) return <div data-file-box="page"><PageLoading>Opening the database</PageLoading></div>;
  if (!client) return <FileLoadFailed kind="DB Client" reason={failure ?? 'failed'} onRetry={() => { void load(); loadDbClientAgain(); }} />;

  return (
    <div data-file-box="page">
      <ProjectFileTabs currentView="db-client" currentFile={client} />
      <DataViewerModeToolbar activeMode={mode} dbType={dbType} onModeChange={setMode} />
      {catalogId ? (
        <div className={mode === 'data' ? 'contents' : 'hidden'}>
          <DataViewer connectionId={catalogId} stateKey={`${client.uid}:${catalogId}`} fileKey={fileKey} onDbTypeChange={setDbType} active={mode === 'data'} />
        </div>
      ) : null}
      {mountedModesRef.current.has('query') && catalogId ? (
        <div className={mode === 'query' ? 'contents' : 'hidden'}>
          <DataQueryView connectionId={catalogId} dbClientId={Number(client.id)} initialTable={queryInitialTable} openNonce={queryOpenNonce} />
        </div>
      ) : null}
      {mountedModesRef.current.has('erd') ? (
        <div className={mode === 'erd' ? 'contents' : 'hidden'}>
          <ERDView
            nodes={nodes} edges={edges} setNodes={setNodes} setEdges={setEdges}
            onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={() => {}}
            onNodeClick={() => {}} onPaneClick={() => {}} onMove={handleCanvasMove}
            onEdgeClick={(_, edge) => setSelectedEdgeId(edge.id)}
            addEntity={() => {}} handleExportSQL={() => {}} handleExportImage={() => handleExportImage(client.name)}
            onAutoLayout={handleAutoLayout}
            onDatabaseSchemaApplied={handleSchemaApplied}
            isReadOnly isDbClient sourceConnectionId={catalogId}
            isActive={mode === 'erd'}
            onEdgeReconnect={nextEdges => { void saveLayout(viewportRef.current, getNodes(), nextEdges); }}
            onNodeDragStop={scheduleLayoutSave}
            onMoveEnd={handleCanvasMoveEnd}
            isLoading={schemaLoading}
            lastView={lastViewRef.current}
          />
          <RelationshipPropertiesModal
            isOpen={!!selectedEdgeId}
            onOpenChange={open => { if (!open) setSelectedEdgeId(null); }}
            selectedEdge={edges.find(edge => edge.id === selectedEdgeId) || null}
            nodes={nodes}
            handleEdgeUpdate={() => {}}
            handleEdgeFlip={handleEdgeFlip}
            deleteEdge={() => {}}
            moveOnly
          />
        </div>
      ) : null}
    </div>
  );
}
