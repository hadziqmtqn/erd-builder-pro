import { readPendingERDCanvas } from '@/lib/erd-draft-canvas';
import { useEditorActive } from '@/contexts/FileSessionContext';
import { useState, useCallback, useRef, useEffect } from 'react';
import { apiFetch, isInstalledApp } from '../lib/api';
import { loadFile, type FileLoadFailure } from '../lib/file-load';
import { 
  useNodesState, 
  useEdgesState, 
  addEdge, 
  Node, 
  Edge, 
  OnConnect, 
  Viewport, 
  useReactFlow 
} from '@xyflow/react';
import { toast } from 'sonner';
import { Entity, Column, Diagram, DraftType, Relationship } from '../types';
import { localPersistence } from '../lib/localPersistence';
import { ShownDocuments } from '../lib/shown-documents';
import { useUndoRedo } from './useUndoRedo';
import { deletedToo, useUndoToast } from './useUndoToast';
import { useERDHistoryShortcuts } from './useERDHistoryShortcuts';
import { buildErdIndexes, erdColumnKey, erdSourceColumnKey } from '../lib/erd-indexes';
import { getForeignKeyConstraintName } from '../lib/diagram-payload';
import { databaseColumnToERD } from '../lib/column-metadata';
import { foreignKeysWithinDatabase } from '../lib/db-client-schema';
import { hasViewportChanged, readRememberedViewport, readSavedViewport, rememberViewport } from '../lib/erd-viewport';
import { separateTables } from '../lib/erd-geometry';
import { erdCanvasFromDiagram } from '../lib/erd-canvas-data';
import { markForeignKeyColumns } from '../lib/erd-foreign-keys';
import { canRelateTypes } from '../lib/relation-types';
import { takeBackDuplicateTableName, tellDuplicateTableName } from '../lib/table-names';

export function useERDSession(
  isPublicView: boolean,
  isGuest: boolean,
  isAuthenticated: boolean | null,
  setView: (view: any) => void,
  options?: {
    broadcastNodeMove?: (id: string, x: number, y: number) => void;
    broadcastNodeUpdate?: (id: string, data: Entity) => void;
    broadcastEdgesUpdate?: (edges: Edge[]) => void;
    onEditEntity?: (entityId: string) => void;
    onDeleteEntity?: (entityId: string) => void;
    /** A loader put this content on screen, with the DBML text that belongs to it. */
    onDiagramShown?: (diagram: Diagram) => void;
  },
  historyShortcuts = true,
  shownDocuments?: ShownDocuments,
) {
  const shown = useRef(shownDocuments ?? new ShownDocuments()).current;
  const editorActive = useEditorActive();
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<Entity>>([]);
  const [isItemLoading, setIsItemLoading] = useState(false);
  const [loadFailure, setLoadFailure] = useState<FileLoadFailure | null>(null);
  const [saveCounter, setSaveCounter] = useState(0);
  
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const viewportRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const settledViewportRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const viewportKeyRef = useRef<string | null>(null);
  const { setViewport, getNodes, getEdges } = useReactFlow();

  // Wrapped onNodesChange to broadcast movement
  const onNodesChangeWrapped = useCallback((changes: any) => {
    onNodesChange(changes);
    
    // Broadcast movement
    changes.forEach((change: any) => {
      if (change.type === 'position' && change.position) {
        options?.broadcastNodeMove?.(change.id, change.position.x, change.position.y);
      }
    });
  }, [onNodesChange, options?.broadcastNodeMove]);

  // Wrapped onEdgesChange
  const onEdgesChangeWrapped = useCallback((changes: any) => {
    onEdgesChange(changes);
    // Broadcast edges update after change
    setTimeout(() => {
      options?.broadcastEdgesUpdate?.(edges);
    }, 0);
  }, [onEdgesChange, options?.broadcastEdgesUpdate, edges]);
  
  // Undo/Redo Hook
  const undoToast = useUndoToast();
  const { takeSnapshot: rawTakeSnapshot, undo, redo, canUndo, canRedo, clearHistory } = useUndoRedo(undoToast.forget);

  // Wrapped takeSnapshot that also marks data as dirty for auto-save
  const takeSnapshot = useCallback((n: Node<Entity>[], e: Edge[]) => {
    rawTakeSnapshot(n, e);
    setSaveCounter(prev => prev + 1);
  }, [rawTakeSnapshot]);

  const handleUndo = useCallback(() => {
    const prev = undo(nodes, edges);
    if (prev) {
      setNodes(prev.nodes);
      setEdges(prev.edges);
      setSaveCounter(counter => counter + 1);
    }
  }, [undo, nodes, edges, setNodes, setEdges]);

  undoToast.undoRef.current = handleUndo;

  const handleRedo = useCallback(() => {
    const next = redo(nodes, edges);
    if (next) {
      setNodes(next.nodes);
      setEdges(next.edges);
      setSaveCounter(counter => counter + 1);
    }
  }, [redo, nodes, edges, setNodes, setEdges]);

  const isGuestRef = useRef(isGuest);
  useEffect(() => { isGuestRef.current = isGuest; }, [isGuest]);
  const isGuestCheck = (): boolean =>
    isGuestRef.current || sessionStorage.getItem('auth_mode') === 'guest';

  const loadingRef = useRef<{ id: string | number } | null>(null);
  const onDiagramShown = options?.onDiagramShown;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  const handleDiagramSelect = useCallback(async (id: number | string, setActiveDiagramId: (id: any) => void, options?: { silent?: boolean, isStale?: () => boolean; force?: boolean }): Promise<any> => {
    // Prevent duplicate concurrent loads for the same ID
    if (loadingRef.current?.id === id) return null;
    const load = { id };
    loadingRef.current = load;
    // A load that started later owns the canvas; a late answer for this one must not replace it.
    const isStale = () => loadingRef.current !== load || !!options?.isStale?.();
    /** Ends a load that has nothing to show. An empty canvas that stays open would be saved over the file (BUG-204). */
    const giveUp = (reason: FileLoadFailure['reason']) => {
      if (loadingRef.current !== load) return null;
      setIsItemLoading(false);
      if (options?.silent || isStale()) return null;
      setLoadFailure({ uid: String(id), reason });
      setActiveDiagramId(null);
      return null;
    };

    if (!options?.silent) {
      setIsItemLoading(true);
      // Update active ID immediately to satisfy routing checks and prevent duplicate triggers from parent
      setActiveDiagramId(id);
      // Clear current view to avoid showing stale data from previous diagram
      setNodes([]);
      setEdges([]);
      // A relationship selected in the previous diagram must not open the
      // Relationship Properties modal of a read-only one (BUG-128).
      setSelectedEdgeId(null);
    }
    try {
      let draft = await localPersistence.getDraft(DraftType.ERD, id);
      let data: Diagram;

      if (isGuestCheck()) {
        let localData = await localPersistence.getResource(id);
        // id bisa berupa uid (UUID) karena sidebar pass `item.uid ?? item.id`.
        // IndexedDB store menggunakan `id` sebagai keyPath, jadi fallback cari by uid.
        if (!localData) {
          const allDiagrams = await localPersistence.getAllResources('erd');
          localData = allDiagrams.find((d: any) => d.uid === id) || null;
        }
        if (!localData) return giveUp('missing');
        data = localData;
      } else {
        if (options?.isStale?.()) return giveUp('failed');
        const { file, failure, isUnreachable } = await loadFile<Diagram>('diagrams', id);
        if (!file) {
          // The page itself says why a file did not open. A reload that failed leaves the canvas as it is.
          if (options?.silent && !isUnreachable && !options.isStale?.()) toast.error("Failed to load diagram details");
          return giveUp(failure);
        }
        data = file;
        if (!draft && data.uid && String(data.uid) !== String(id)) {
          draft = await localPersistence.getDraft(DraftType.ERD, data.uid);
        }
      }
      
      if (!data || data.is_deleted) return giveUp('missing');

      // Ensure entities and relationships are at least empty arrays
      if (!data.entities) data.entities = [];
      if (!data.relationships) data.relationships = [];

      setView('erd');
      if (!options?.silent) clearHistory();

      let finalData = data;

      // Production DB diagram: fetch live schema + merge with saved positions
      // Detection: data.data exists and data.data._type === 'production_db_positions' and data.data.source exists
      // The live schema is DB Client, which only Desktop and CLI serve (BUG-105); web keeps the saved canvas.
      const diagramData = (data as any).data;
      if (diagramData && diagramData._type === 'production_db_positions' && diagramData.source && isInstalledApp()) {
        try {
          const source = diagramData.source;
          const schemaRes = await apiFetch('/api/diagrams/fetch-schema', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: source.type,
              host: source.host,
              port: source.port,
              user: source.user,
              password_encrypted: source.password_encrypted,
              database: source.database,
            }),
          });
          if (schemaRes.ok) {
            const schemaData = await schemaRes.json();
            const savedPositions = diagramData.nodes || {};

            // Convert fetched schema to entities with saved positions
            const liveEntities: Entity[] = (schemaData.schema || []).map((t: any) => {
              const saved = savedPositions[t.table_name] || {};
              return {
                id: t.table_name,
                name: t.table_name,
                x: saved.x ?? 0,
                y: saved.y ?? 0,
                color: saved.color ?? '#6b7280',
                columns: (t.columns || []).map((c: any) => ({
                  ...databaseColumnToERD(c, `${t.table_name}.${c.name}`),
                  _is_fk: (t.foreign_keys || []).some((fk: any) => fk.column === c.name),
                })),
                collapsed: saved.collapsed ?? false,
                hidden_columns: saved.hidden_columns ?? [],
                note: saved.note ?? '',
              };
            });

            // Convert foreign keys to edges
            const liveEdges: Relationship[] = [];
            (schemaData.schema || []).forEach((t: any) => {
              foreignKeysWithinDatabase(schemaData.schema, t).forEach((fk: any) => {
                liveEdges.push({
                  id: crypto.randomUUID(),
                  source_entity_id: t.table_name,
                  target_entity_id: fk.ref_table,
                  source_column_id: `${t.table_name}.${fk.column}`,
                  target_column_id: `${fk.ref_table}.${fk.ref_column}`,
                  source_handle: `col-${t.table_name}.${fk.column}-source`,
                  target_handle: `col-${fk.ref_table}.${fk.ref_column}-target`,
                  label: '',
                  type: 'one-to-many',
                  data: {
                    on_delete: fk.on_delete,
                    on_update: fk.on_update,
                    constraint_name: fk.constraint_name,
                  },
                });
              });
            });

            finalData = {
              ...data,
              entities: liveEntities,
              relationships: liveEdges,
              viewport_x: diagramData.viewport?.x ?? data.viewport_x,
              viewport_y: diagramData.viewport?.y ?? data.viewport_y,
              viewport_zoom: diagramData.viewport?.zoom ?? data.viewport_zoom,
            };
          }
        } catch (err) {
          console.error('Failed to fetch live schema:', err);
          toast.error('Failed to load production DB schema');
        }
      }

      // Ensure entities and relationships are at least empty arrays
      if (!finalData.entities) finalData.entities = [];
      if (!finalData.relationships) finalData.relationships = [];

      const { nodes: flowNodes, edges: flowEdges } = erdCanvasFromDiagram(finalData);

      // === STALE GUARD: If the user has navigated to a different diagram    ===
      // === while this fetch was in-flight, discard to prevent stale data    ===
      // === overwriting the correct diagram's canvas.                        ===
      if (isStale()) {
        if (loadingRef.current === load) setIsItemLoading(false);
        return;
      }

      // === UUID CORRECTION: After the diagram data is loaded, ensure        ===
      // === activeDiagramId uses the UUID (uid), not the numeric id that may ===
      // === have been passed from the URL (race condition on initial load).  ===
      if (finalData.uid && String(finalData.uid) !== String(id)) {
        setActiveDiagramId(finalData.uid);
      }

      // === PENDING DDL GUARD: When a pending DDL (from Create/Update ERD      ===
      // === from SQL) was applied by ERDView's effect while this fetch was    ===
      // === in-flight, don't overwrite the DDL-applied data with empty server ===
      // === data (the diagram was just created and has no entities yet).      ===
      const latestDraft = await localPersistence.getDraft(DraftType.ERD, finalData.uid || id);
      if (isStale()) {
        if (loadingRef.current === load) setIsItemLoading(false);
        return null;
      }
      // Another tab may have uploaded the draft after the server answered; it is then newer than that answer.
      const shownDraft = draft?.sync_pending && draft.updated_at === latestDraft?.updated_at ? draft : latestDraft ?? draft;
      const pendingCanvas = readPendingERDCanvas(shownDraft);
      const shownId = String(finalData.uid ?? id);
      const hasCanvas = !!options?.silent && nodesRef.current.length > 0;
      if (options?.force || !hasCanvas) {
        if (shownDraft && pendingCanvas) shown.showDraft(DraftType.ERD, shownId, shownDraft);
        else shown.showServer(DraftType.ERD, shownId, finalData);
        // The text belongs to the canvas on screen, so that of a draft that is not uploaded yet comes from the draft (BUG-152).
        const dbmlSource = pendingCanvas?.dbmlSource ?? finalData.dbml_source ?? finalData.dbmlSource ?? '';
        finalData = { ...finalData, dbml_source: dbmlSource, dbmlSource };
        onDiagramShown?.(finalData);
        // Undo would bring back the canvas from before this load and save it over the newer version.
        if (options?.silent) clearHistory();
      }
      setNodes(prev => options?.force || prev.length === 0 ? pendingCanvas?.nodes ?? flowNodes : prev);
      setEdges(prev => options?.force || prev.length === 0 ? pendingCanvas?.edges ?? flowEdges : prev);
      setSelectedNodeId(null);

      // === Apply saved viewport BEFORE hiding loading overlay ===
      // This prevents a visible snap/flash from (0,0) to the correct position
      let pendingViewport: Viewport | null = null;
      if (shownDraft?.sync_pending) {
        try { pendingViewport = readSavedViewport(JSON.parse(shownDraft.data)); } catch { /* ignore invalid local draft */ }
      }
      const refreshed = hasCanvas && viewportKeyRef.current === shownId;
      viewportKeyRef.current = shownId;
      const savedViewport = readRememberedViewport(shownId) ?? pendingViewport ?? readSavedViewport(finalData);
      if (refreshed) {
        // The same diagram with newer content: the viewer stays where they are looking.
      } else if (savedViewport) {
        setViewport(savedViewport, { duration: 0 });
        viewportRef.current = savedViewport;
        settledViewportRef.current = savedViewport;
      } else {
        const defaultViewport = { x: 0, y: 0, zoom: 1 };
        setViewport(defaultViewport, { duration: 0 });
        viewportRef.current = defaultViewport;
        settledViewportRef.current = defaultViewport;
      }

      // Now hide loading — viewport is already in the correct position
      setIsItemLoading(false);
      if (!options?.silent) setLoadFailure(null);

      return finalData;
    } catch (err) {
      console.error('Failed to load the diagram:', err);
      return giveUp('failed');
    } finally {
      if (loadingRef.current === load) loadingRef.current = null;
    }
  }, [clearHistory, setNodes, setEdges, setSelectedNodeId, setSelectedEdgeId, setViewport, onDiagramShown]);

  const extractColumnIdFromHandle = useCallback((handle?: string | null) => {
    if (!handle) return null;
    return handle.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
  }, []);

  const getRelationKey = useCallback((edge: Edge) => {
    const sourceColId = extractColumnIdFromHandle(edge.sourceHandle);
    const targetColId = extractColumnIdFromHandle(edge.targetHandle);
    if (!sourceColId || !targetColId) return null;

    const endpointA = `${edge.source}:${sourceColId}`;
    const endpointB = `${edge.target}:${targetColId}`;
    return [endpointA, endpointB].sort().join('::');
  }, [extractColumnIdFromHandle]);

  const dedupeEdgesByRelation = useCallback((inputEdges: Edge[]) => {
    const seenKeys = new Set<string>();
    const rawEdges: Edge[] = [];
    let hasDuplicates = false;

    for (const edge of inputEdges) {
      const key = getRelationKey(edge);
      if (!key) {
        rawEdges.push(edge);
        continue;
      }

      if (seenKeys.has(key)) {
        hasDuplicates = true;
        continue;
      }

      seenKeys.add(key);
      rawEdges.push(edge);
    }

    return hasDuplicates ? rawEdges : inputEdges;
  }, [getRelationKey]);

  const onConnect: OnConnect = useCallback((params) => {
    if (isPublicView) return;

    const erdIndexes = buildErdIndexes(nodes, edges);
    const sourceNode = erdIndexes.nodesById.get(params.source);
    const targetNode = erdIndexes.nodesById.get(params.target);

    if (sourceNode && targetNode && params.sourceHandle && params.targetHandle) {
      const sourceColId = params.sourceHandle.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
      const targetColId = params.targetHandle.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');

      const sourceCol = erdIndexes.columnsByNodeAndId.get(erdColumnKey(sourceNode.id, sourceColId));
      const targetCol = erdIndexes.columnsByNodeAndId.get(erdColumnKey(targetNode.id, targetColId));

      if (sourceCol && targetCol && !canRelateTypes(sourceCol.type, targetCol.type)) {
        toast.error(`Type Mismatch`, {
          description: `Cannot connect ${sourceCol.type} to ${targetCol.type}. Relationships must have matching data types.`,
          duration: 4000
        });
        return;
      }
    }

    const sourceColumnId = extractColumnIdFromHandle(params.sourceHandle);
    const targetColumnId = extractColumnIdFromHandle(params.targetHandle);
    const sourceColumn = sourceNode && sourceColumnId
      ? erdIndexes.columnsByNodeAndId.get(erdColumnKey(sourceNode.id, sourceColumnId))
      : undefined;
    const targetColumn = targetNode && targetColumnId
      ? erdIndexes.columnsByNodeAndId.get(erdColumnKey(targetNode.id, targetColumnId))
      : undefined;
    const foreignKeyNode = sourceColumn?.is_pk && !targetColumn?.is_pk ? targetNode : sourceNode;
    const foreignKeyColumn = sourceColumn?.is_pk && !targetColumn?.is_pk ? targetColumn : sourceColumn;
    const constraintName = foreignKeyNode && foreignKeyColumn
      ? getForeignKeyConstraintName(foreignKeyNode.data.name, foreignKeyColumn.name)
      : undefined;
    const candidate = {
      ...params,
      animated: false,
      type: 'smoothstep',
      label: '1:N',
      data: constraintName ? { constraint_name: constraintName } : undefined,
    } as unknown as Edge;
    const candidateKey = getRelationKey(candidate);
    if (candidateKey && sourceNode && targetNode) {
      // === EXACT DUPLICATE (same source col + same target col) ===
      // Block re-creating an identical relation. Use BOTH column ID and
      // column NAME to make the check robust against stale IDs.
      const cSrcId = extractColumnIdFromHandle(candidate.sourceHandle);
      const cTgtId = extractColumnIdFromHandle(candidate.targetHandle);
      const cSrcName = erdIndexes.columnsByNodeAndId.get(erdColumnKey(sourceNode.id, cSrcId || ''))?.name?.toLowerCase();
      const cTgtName = erdIndexes.columnsByNodeAndId.get(erdColumnKey(targetNode.id, cTgtId || ''))?.name?.toLowerCase();
      const cSrcNameKey = cSrcName ? `${candidate.source}:${cSrcName}` : null;
      const cTgtNameKey = cTgtName ? `${candidate.target}:${cTgtName}` : null;

      const duplicateById = !!candidateKey && erdIndexes.edgesByRelationKey.has(candidateKey);
      const duplicateByName = cSrcNameKey && cTgtNameKey
        ? erdIndexes.edgesByRelationName.has([cSrcNameKey, cTgtNameKey].sort().join('::'))
        : false;

      if (duplicateById || duplicateByName) {
        toast.info('Relation already exists');
        return;
      }

      // === STRICT FK RULE: 1 FK column = max 1 PK ===
      // Block polymorphic associations (one FK relating to two PKs).
      // Use column NAME (more reliable than ID) to identify the column.
      if (cSrcName) {
        const conflictingEdge = erdIndexes.edgesBySourceColumnName.get(
          erdSourceColumnKey(sourceNode.data.name, cSrcName),
        )?.[0];
        if (conflictingEdge) {
          const targetTable = erdIndexes.nodesById.get(conflictingEdge.target);
          toast.error('FK already related', {
            description: `This column is already related to ${targetTable?.data.name || 'another table'}. One FK column can only point to one PK.`,
            duration: 4000,
          });
          return;
        }
      }
    }

    takeSnapshot(nodes, edges);
    const newEdges = dedupeEdgesByRelation(addEdge(candidate, edges));
    setEdges(newEdges);
    options?.broadcastEdgesUpdate?.(newEdges);
  }, [setEdges, isPublicView, nodes, takeSnapshot, edges, options?.broadcastEdgesUpdate, dedupeEdgesByRelation, getRelationKey, extractColumnIdFromHandle]);

  const getUniqueName = (baseName: string, currentNodes: Node<Entity>[]) => {
    let name = baseName;
    let counter = 1;
    while (currentNodes.some(n => n.data.name.toLowerCase() === name.toLowerCase())) {
      name = `${baseName}_${counter}`;
      counter++;
    }
    return name;
  };

  const addEntity = () => {
    const id = Math.random().toString(36).substring(2, 11);
    const uniqueName = getUniqueName('NewTable', nodes);

    // Calculate the center of the current viewport
    const { x, y, zoom } = viewportRef.current;
    
    // Convert screen center to flow coordinates
    // We adjust for the sidebar (approx 260px in the current layout)
    const centerX = -x / zoom + (window.innerWidth - 260) / (2 * zoom);
    const centerY = -y / zoom + window.innerHeight / (2 * zoom);
    
    const newEntity: Entity = {
      id,
      name: uniqueName,
      x: centerX - 100, // Center the table (approx 200px width)
      y: centerY - 50,
      color: '#6b7280',
      columns: [
        { id: Math.random().toString(36).substring(2, 11), name: 'id', type: 'INT', is_pk: true, is_nullable: false, sort_order: 0 }
      ],
    };
    const newNode: Node<Entity> = { id, type: 'entity', position: { x: newEntity.x, y: newEntity.y }, data: newEntity };
    takeSnapshot(nodes, edges);
    setNodes((nds) => {
      const next = separateTables(nds.concat(newNode));
      options?.broadcastNodeUpdate?.(newNode.id, newNode.data);
      return next;
    });
    return id;
  };

  /** Puts an edited table on the canvas. False when another table has its new name: then nothing changes (BUG-176). */
  const updateEntity = useCallback((updatedEntity: Entity): boolean => {
    if (takeBackDuplicateTableName(updatedEntity, nodes, tellDuplicateTableName) !== updatedEntity) return false;

    takeSnapshot(nodes, edges);
    setNodes((nds) => {
      const newNodes = nds.map((node) => {
        if (node.id === updatedEntity.id) {
          options?.broadcastNodeUpdate?.(node.id, updatedEntity);
          return { ...node, data: updatedEntity };
        }
        return node;
      });
      
      const typeBefore = (nodeId: string, columnId: string) =>
        nds.find(n => n.id === nodeId)?.data.columns.find((c: any) => c.id === columnId)?.type ?? '';

      setEdges((eds) => {
        const invalidEdgeIds: string[] = [];
        
        eds.forEach(edge => {
          if (edge.source === updatedEntity.id || edge.target === updatedEntity.id) {
            const sourceNode = newNodes.find(n => n.id === edge.source);
            const targetNode = newNodes.find(n => n.id === edge.target);
            
            if (sourceNode && targetNode && edge.sourceHandle && edge.targetHandle) {
               const sourceColId = edge.sourceHandle.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
               const targetColId = edge.targetHandle.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
               
               const sourceCol = sourceNode.data.columns.find((c: any) => c.id === sourceColId);
               const targetCol = targetNode.data.columns.find((c: any) => c.id === targetColId);
               
               // Only this edit may end a relation: types that already differed, as in an import, stay linked (BUG-178).
               if (sourceCol && targetCol && !canRelateTypes(sourceCol.type, targetCol.type)
                 && canRelateTypes(typeBefore(edge.source, sourceColId), typeBefore(edge.target, targetColId))) {
                 invalidEdgeIds.push(edge.id);
               }
            }
          }
        });
        
        if (invalidEdgeIds.length > 0) {
          setTimeout(() => {
            toast.warning("Relations Removed", {
              description: "Some relations were automatically deleted because the column types no longer matched.",
              duration: 5000
            });
          }, 0);
          const nextEdges = eds.filter(e => !invalidEdgeIds.includes(e.id));
          options?.broadcastEdgesUpdate?.(nextEdges);
          return nextEdges;
        }
        return [...eds];
      });
      
      return separateTables(newNodes);
    });

    const columns = nodes.find(node => node.id === updatedEntity.id)?.data.columns ?? [];
    const gone = columns.filter(column => !updatedEntity.columns.some(({ id }) => id === column.id));
    if (gone.length > 0) undoToast.tell(gone.length === 1 ? gone[0].name : '', gone.length === 1 ? 'deleted' : `${gone.length} columns deleted`);
    return true;
  }, [setNodes, setEdges, takeSnapshot, nodes, edges, options?.broadcastNodeUpdate, options?.broadcastEdgesUpdate]);

  const deleteEntity = useCallback((id: string) => {
    takeSnapshot(nodes, edges);
    setNodes((nds) => nds.filter((node) => node.id !== id));
    const nextEdges = edges.filter((edge) => edge.source !== id && edge.target !== id);
    setEdges(nextEdges);
    options?.broadcastEdgesUpdate?.(nextEdges);
    setSelectedNodeId(null);
    options?.onDeleteEntity?.(id);
    const table = nodes.find((node) => node.id === id);
    if (table) undoToast.tell(table.data.name, 'deleted', deletedToo(edges.length - nextEdges.length, 'relationship'));
  }, [setNodes, setEdges, takeSnapshot, nodes, edges, options?.broadcastEdgesUpdate, options?.onDeleteEntity]);

  const duplicateEntity = useCallback((sourceId: string) => {
    const sourceNode = nodes.find(n => n.id === sourceId);
    if (!sourceNode) return;

    // Generate new entity ID
    const newId = Math.random().toString(36).substring(2, 11);
    // Get unique name (e.g., "users" -> "users_1" if "users" exists)
    const uniqueName = getUniqueName(sourceNode.data.name, nodes);

    // Deep clone columns with NEW column IDs so the duplicate is fully independent.
    // Reset _is_fk because the new entity has no outgoing edges.
    const clonedColumns: Column[] = sourceNode.data.columns.map((col) => ({
      id: Math.random().toString(36).substring(2, 11),
      name: col.name,
      type: col.type,
      is_pk: col.is_pk,
      is_nullable: col.is_nullable,
      enum_name: col.enum_name,
      enum_values: col.enum_values,
      sort_order: col.sort_order,
      _is_fk: false,
    }));

    // React Flow position is authoritative; data.x/y can lag behind after dragging.
    const duplicatePosition = {
      x: sourceNode.position.x + 36,
      y: sourceNode.position.y + 36,
    };
    const newEntity: Entity = {
      id: newId,
      name: uniqueName,
      x: duplicatePosition.x,
      y: duplicatePosition.y,
      color: sourceNode.data.color,
      columns: clonedColumns,
    };
    const newNode: Node<Entity> = {
      id: newId,
      type: 'entity',
      position: duplicatePosition,
      data: newEntity,
    };

    takeSnapshot(nodes, edges);
    setNodes((nds) => {
      const next = separateTables(nds.concat(newNode));
      options?.broadcastNodeUpdate?.(newNode.id, newNode.data);
      return next;
    });
    setSelectedNodeId(newId);
    toast.success(`Duplicated as "${uniqueName}"`, {
      description: `${clonedColumns.length} column${clonedColumns.length === 1 ? '' : 's'} copied. Relationships were not duplicated.`,
    });
  }, [nodes, takeSnapshot, setNodes, setSelectedNodeId, options?.broadcastNodeUpdate]);

  const handleEdgeUpdate = (edgeId: string, update: string | { label?: string; data?: Record<string, any> }) => {
    takeSnapshot(nodes, edges);
    const patch = typeof update === 'string' ? { label: update } : update;
    const nextEdges = edges.map((edge) => edge.id === edgeId
      ? { ...edge, ...patch, data: { ...(edge.data || {}), ...(patch.data || {}) } }
      : edge);
    setEdges(nextEdges);
    options?.broadcastEdgesUpdate?.(nextEdges);
  };

  const toggleEdgeSide = useCallback((handleId?: string | null) => {
    if (!handleId) return handleId;
    if (handleId.endsWith('-source')) return handleId.replace(/-source$/, '-source-l');
    if (handleId.endsWith('-source-l')) return handleId.replace(/-source-l$/, '-source');
    if (handleId.endsWith('-target')) return handleId.replace(/-target$/, '-target-r');
    if (handleId.endsWith('-target-r')) return handleId.replace(/-target-r$/, '-target');
    return handleId;
  }, []);

  const handleEdgeFlip = useCallback((edgeId: string) => {
    const edge = edges.find(e => e.id === edgeId);
    if (!edge) return;

    const nextEdges = edges.map((current) => {
      if (current.id !== edgeId) return current;
      return {
        ...current,
        sourceHandle: toggleEdgeSide(current.sourceHandle),
        targetHandle: toggleEdgeSide(current.targetHandle),
      };
    });

    takeSnapshot(nodes, edges);
    setEdges(nextEdges);
    options?.broadcastEdgesUpdate?.(nextEdges);
  }, [edges, nodes, setEdges, takeSnapshot, options?.broadcastEdgesUpdate, toggleEdgeSide]);

  const deleteEdge = (id: string) => {
    takeSnapshot(nodes, edges);
    const nextEdges = edges.filter((edge) => edge.id !== id);
    setEdges(nextEdges);
    options?.broadcastEdgesUpdate?.(nextEdges);
    setSelectedEdgeId(null);
    if (nextEdges.length < edges.length) undoToast.tell('', 'Relationship deleted');
  };

  const resolveEdgeHandles = useCallback((
    edge: Edge,
    sourceNode: Node<Entity>,
    targetNode: Node<Entity>,
  ): Edge => {
    const sourceColId = edge.sourceHandle?.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
    const targetColId = edge.targetHandle?.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');

    if (!sourceColId || !targetColId) return edge;

    const sourceCol = sourceNode.data.columns.find((c: any) => c.id === sourceColId);
    const targetCol = targetNode.data.columns.find((c: any) => c.id === targetColId);

    // Keep the semantic direction stable: arrows still point to the PK side.
    // When the user drags from PK → FK, flip the edge so FK → PK, AND
    // recompute the handle IDs with the correct `-source`/`-target` suffix
    // based on the (new) source/target X positions. Copying the old handles
    // verbatim leaves mismatched suffixes (e.g. `-target` on a source side),
    // which makes the edge invisible on the canvas even though it exists in state.
    if (sourceCol && targetCol && sourceCol.is_pk && !targetCol.is_pk) {
      const flippedSourceNode = targetNode; // homebases becomes new source
      const flippedTargetNode = sourceNode; // institutions becomes new target
      const flippedSourceColId = targetColId; // institution_id
      const flippedTargetColId = sourceColId; // id
      const sx = flippedSourceNode.position.x || 0;
      const tx = flippedTargetNode.position.x || 0;
      return {
        ...edge,
        source: edge.target,
        target: edge.source,
        sourceHandle: sx < tx
          ? `col-${flippedSourceColId}-source`
          : `col-${flippedSourceColId}-source-l`,
        targetHandle: sx < tx
          ? `col-${flippedTargetColId}-target`
          : `col-${flippedTargetColId}-target-r`,
      };
    }

    // Detect malformed handles left over from older flip logic — only flag
    // suffixes that are IMPOSSIBLE for the given side, not a user-chosen
    // alternative side. The source side allows `-source` OR `-source-l`
    // (right or left), and the target side allows `-target` OR `-target-r`.
    // Reconnecting an edge endpoint to a different side (onReconnect) must
    // be preserved here.
    const sourceHasImpossibleSuffix = edge.sourceHandle
      ? edge.sourceHandle.endsWith('-target') || edge.sourceHandle.endsWith('-target-r')
      : false;
    const targetHasImpossibleSuffix = edge.targetHandle
      ? edge.targetHandle.endsWith('-source') || edge.targetHandle.endsWith('-source-l')
      : false;

    // Preserve any user-selected handles IF both sides have valid suffixes
    // (including the side choice they picked via onReconnect).
    if (edge.sourceHandle && edge.targetHandle && !sourceHasImpossibleSuffix && !targetHasImpossibleSuffix) {
      return edge;
    }

    // Otherwise (malformed suffixes or missing handles), fall through to
    // recompute. The X position gives a sensible default side.
    const sx = sourceNode.position.x || 0;
    const tx = targetNode.position.x || 0;
    const defaultSourceSuffix = sx < tx ? '-source' : '-source-l';
    const defaultTargetSuffix = sx < tx ? '-target' : '-target-r';

    return {
      ...edge,
      sourceHandle: edge.sourceHandle
        ? edge.sourceHandle.replace(/-(source|target)(-(l|r))?$/, defaultSourceSuffix)
        : `col-${sourceColId}${defaultSourceSuffix}`,
      targetHandle: edge.targetHandle
        ? edge.targetHandle.replace(/-(source|target)(-(l|r))?$/, defaultTargetSuffix)
        : `col-${targetColId}${defaultTargetSuffix}`,
    };
  }, []);

  useEffect(() => {
    const nodesById = new Map(nodes.map(node => [node.id, node]));
    
    // Only update if edges actually changed their geometry/connection
    setEdges(eds => {
      let isChanged = false;
      const newEds = eds.map(edge => {
        const sourceNode = nodesById.get(edge.source);
        const targetNode = nodesById.get(edge.target);
        if (!sourceNode || !targetNode) return edge;

        const resolved = resolveEdgeHandles(edge, sourceNode, targetNode);
        if (
          resolved.source !== edge.source ||
          resolved.target !== edge.target ||
          resolved.sourceHandle !== edge.sourceHandle ||
          resolved.targetHandle !== edge.targetHandle
        ) {
          isChanged = true;
          return resolved;
        }

        return edge;
      });
      
      const deduped = dedupeEdgesByRelation(isChanged ? newEds : eds);
      return deduped === eds ? eds : deduped;
    });

    // Runs whenever the relationships are set, also to the same ones, because a reload or a table edit replaces the
    // columns (BUG-169). It keeps the same nodes when no mark changes.
    setNodes(nds => markForeignKeyColumns(nds, edges));
  }, [edges, resolveEdgeHandles, setNodes, setEdges, dedupeEdgesByRelation]);

  // Reconcile edge handles after a node finishes dragging.
  // Existing user-selected handles stay intact; only missing handles are filled in.
  const onNodeDragStop = useCallback(() => {
    const currentNodes = getNodes() as Node<Entity>[];
    const currentNodesById = new Map(currentNodes.map(node => [node.id, node]));
    
    setEdges(eds => {
      let isChanged = false;
      const newEds = eds.map(edge => {
        const sourceNode = currentNodesById.get(edge.source);
        const targetNode = currentNodesById.get(edge.target);
        if (!sourceNode || !targetNode) return edge;

        const resolved = resolveEdgeHandles(edge, sourceNode, targetNode);
        if (
          resolved.source !== edge.source ||
          resolved.target !== edge.target ||
          resolved.sourceHandle !== edge.sourceHandle ||
          resolved.targetHandle !== edge.targetHandle
        ) {
          isChanged = true;
          return resolved;
        }
        return edge;
      });
      const deduped = dedupeEdgesByRelation(isChanged ? newEds : eds);
      return deduped === eds ? eds : deduped;
    });
    
    setSaveCounter(counter => counter + 1);
  }, [setEdges, getNodes, resolveEdgeHandles, dedupeEdgesByRelation]);

  const handleMoveEnd = useCallback((event: MouseEvent | TouchEvent | null, v: Viewport) => {
    const previous = settledViewportRef.current;
    const changed = hasViewportChanged(previous, v);
    viewportRef.current = v;
    settledViewportRef.current = v;
    // Panning or zooming is not an edit: saving here told every other user someone saved the file (BUG-084).
    if (!isPublicView && event && changed && viewportKeyRef.current) rememberViewport(viewportKeyRef.current, v);
  }, [isPublicView]);

  // ── ERD Keyboard Shortcuts (undo/redo), only while the ERD view is shown ──
  useERDHistoryShortcuts(historyShortcuts, canUndo, canRedo, handleUndo, handleRedo);

  // ── ERD Custom Event Listener (deleteEntity) ──
  // Dispatched from EntityNode.tsx dropdown menu actions
  useEffect(() => {
    const onDeleteEntity = (e: Event) => {
      if (!editorActive()) return;
      const detail = (e as CustomEvent).detail;
      deleteEntity(detail);
    };
    window.addEventListener('deleteEntity', onDeleteEntity);
    return () => {
      window.removeEventListener('deleteEntity', onDeleteEntity);
    };
  }, [deleteEntity]);

  return {
    nodes, setNodes, onNodesChange: onNodesChangeWrapped,
    edges, setEdges, onEdgesChange: onEdgesChangeWrapped,
    selectedNodeId, setSelectedNodeId,
    selectedEdgeId, setSelectedEdgeId,
    onConnect,
    addEntity,
    duplicateEntity,
    updateEntity,
    deleteEntity,
    handleEdgeUpdate,
    handleEdgeFlip,
    deleteEdge,
    handleDiagramSelect,
    viewportRef,
    undo: handleUndo,
    redo: handleRedo,
    canUndo,
    canRedo,
    takeSnapshot,
    /** Takes the message with Undo away: its canvas is no longer on screen. */
    forgetUndoToast: undoToast.forget,
    isItemLoading,
    loadFailure,
    saveCounter,
    onNodeDragStop,
    onMoveEnd: handleMoveEnd,
    // Expose helpers for use in ERDView's onReconnect
    extractColumnIdFromHandle,
    getRelationKey,
    dedupeEdgesByRelation,
  };
}
