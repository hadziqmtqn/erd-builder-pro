import { useState, useCallback, useRef, useEffect } from 'react';
import { toast } from 'sonner';
import { Node, Edge, Viewport } from '@xyflow/react';
import { Diagram, Entity, DraftType } from '../types';
import { localPersistence } from '../lib/localPersistence';
import { findGuestFile } from '../lib/guest-files';
import { edgeToRelationship } from '../lib/diagram-payload';
import { apiFetch } from '../lib/api';
import { ShownDocuments } from '../lib/shown-documents';
import { hasTableOf, syncDBMLWithCanvas } from '../lib/dbml-canvas-sync';
import { applyDBMLMetadata } from '../lib/dbml-converter';
import { isDbmlCoreLoaded, loadDbmlCore } from '../lib/dbml-core';
import { isSameCanvas, type SavedCanvas } from '../lib/saved-canvas';
import { toastCreateError } from '../lib/file-types';

function normalizeDiagramRecord(diagram: any): Diagram {
  if (!diagram) return diagram;
  return {
    ...diagram,
    project_id: diagram.project_id ?? diagram.projectId ?? null,
    source_type: diagram.source_type ?? diagram.sourceType,
    source_connection_id: diagram.source_connection_id ?? diagram.sourceConnectionId,
    dbml_source: diagram.dbml_source ?? diagram.dbmlSource ?? '',
    _version: diagram._version ?? diagram.version,
    created_at: diagram.created_at ?? diagram.createdAt,
    updated_at: diagram.updated_at ?? diagram.updatedAt,
  };
}

function schemaFingerprint(nodes: Node<Entity>[], edges: Edge[]): string {
  const tableById = new Map(nodes.map(n => [n.id, n]));
  const columnName = (nodeId: string, handle?: string | null) => {
    const node = tableById.get(nodeId);
    const colId = handle?.replace(/^col-/, '').replace(/-(source|target)(-(l|r))?$/, '');
    return node?.data.columns.find(c => c.id === colId)?.name ?? '';
  };
  return JSON.stringify({
    nodes: nodes.map(n => ({
      name: n.data.name,
      columns: (n.data.columns || []).map(c => ({
        name: c.name,
        type: c.type,
        is_pk: c.is_pk,
        is_nullable: c.is_nullable,
        default_value: c.default_value,
        is_unique: c.is_unique,
        comment: c.comment,
        enum_name: c.enum_name,
        enum_values: c.enum_values,
      })).sort((a, b) => a.name.localeCompare(b.name)),
      comment: n.data.comment || '',
      constraints: (n.data.constraints || []).map(constraint => ({
        kind: constraint.kind,
        name: constraint.name || '',
        columns: (constraint.column_ids || []).map(id => n.data.columns.find(column => column.id === id)?.name || id).sort(),
        expression: constraint.expression || '',
      })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      indexes: (n.data.indexes || []).map(index => ({
        name: index.name,
        is_unique: Boolean(index.is_unique),
        algorithm: index.algorithm || '',
        columns: (index.column_ids || []).map(id => n.data.columns.find(column => column.id === id)?.name || id).sort(),
      })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    })).sort((a, b) => a.name.localeCompare(b.name)),
    edges: edges.map(e => ({
      source: tableById.get(e.source)?.data.name,
      target: tableById.get(e.target)?.data.name,
      sourceColumn: columnName(e.source, e.sourceHandle),
      targetColumn: columnName(e.target, e.targetHandle),
      on_delete: (e.data as any)?.on_delete,
      on_update: (e.data as any)?.on_update,
      constraint_name: (e.data as any)?.constraint_name,
    })).sort((a, b) => `${a.source}.${a.sourceColumn}>${a.target}.${a.targetColumn}`.localeCompare(`${b.source}.${b.sourceColumn}>${b.target}.${b.targetColumn}`)),
  });
}

const withDbmlSource = (diagram: Diagram, dbmlSource: string): Diagram =>
  diagram.dbml_source === dbmlSource && diagram.dbmlSource === dbmlSource ? diagram : { ...diagram, dbml_source: dbmlSource, dbmlSource };

function readDraftSchemaFingerprint(data: any): string | null {
  try {
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    return parsed?.schema_fingerprint ?? null;
  } catch {
    return null;
  }
}

export function useDiagrams(isAuthenticated: boolean | null, view: 'erd' | 'diagram' | string, isGuest: boolean = false, shownDocuments?: ShownDocuments) {
  const shown = useRef(shownDocuments ?? new ShownDocuments()).current;
  const [diagrams, setDiagrams] = useState<Diagram[]>([]);
  const [activeDiagramId, setActiveDiagramId] = useState<number | string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const [diagramsTotal, setDiagramsTotal] = useState(0);
  const [hasMoreDiagrams, setHasMoreDiagrams] = useState(false);
  const diagramsRef = useRef<Diagram[]>(diagrams);
  const activeDiagramIdRef = useRef(activeDiagramId);
  /** The newest DBML text of every ERD that was loaded or saved here. The list of files can still hold an older one. */
  const dbmlSourceRef = useRef<Record<string, string | null>>({});
  // The text from before the last table was deleted. Undo brings the table back into this text, with its comments.
  const emptiedDbmlRef = useRef<Record<string, string>>({});
  const saveGenerationRef = useRef(new Map<string, number>());
  /** What the last save wrote; null while a save runs or when nothing was saved yet. */
  const savedCanvasRef = useRef<SavedCanvas | null>(null);
  const isCanvasSaved = useCallback((nodes: Node<Entity>[], edges: Edge[]) => isSameCanvas(savedCanvasRef.current, nodes, edges), []);

  const isGuestRef = useRef(isGuest);
  useEffect(() => { isGuestRef.current = isGuest; }, [isGuest]);
  const isGuestCheck = (): boolean =>
    isGuestRef.current || sessionStorage.getItem('auth_mode') === 'guest';

  // Keep refs in sync
  diagramsRef.current = diagrams;
  activeDiagramIdRef.current = activeDiagramId;

  const fetchDiagrams = useCallback(async (isLoadMore = false, projectId: number | null | string = 'all', searchQuery = '', isPublic: boolean | null = null, limit = 10, page?: number, options?: { silent?: boolean; sourceType?: 'blank' | 'production_db' }) => {
    if (isGuestCheck()) {
      const [localResources, localProjects] = await Promise.all([
        localPersistence.getAllResources('erd'),
        localPersistence.getAllResources('project'),
      ]);
      const projectMap = new Map(
        localProjects
          .filter((p: any) => !p.is_deleted)
          .map((p: any) => [String(p.id), { uid: p.uid || String(p.id), name: p.name }])
      );
      let filtered = localResources.filter((f: any) => !f.is_deleted);
      if (options?.sourceType) {
        filtered = filtered.filter((f: any) => (f.source_type ?? f.sourceType ?? 'blank') === options.sourceType);
      }
      if (projectId !== 'all') {
        filtered = filtered.filter((f: any) => String(f.project_id) === String(projectId));
      }
      if (searchQuery) {
        filtered = filtered.filter((f: any) => f.name.toLowerCase().includes(searchQuery.toLowerCase()));
      }
      const enriched = filtered.map((f: any) => ({
        ...f,
        projects: f.projects || projectMap.get(String(f.project_id)) || null,
      }));

      // Sort: newest first by created_at
      enriched.sort((a: any, b: any) => {
        const da = a.created_at ? new Date(a.created_at).getTime() : 0;
        const db = b.created_at ? new Date(b.created_at).getTime() : 0;
        return db - da;
      });

      // Paginate
      const pageSize = limit;
      const pageNum = page !== undefined ? page : 1;
      const startIdx = (pageNum - 1) * pageSize;
      const paged = enriched.slice(startIdx, startIdx + pageSize);

      setDiagrams(paged);
      setDiagramsTotal(enriched.length);
      setHasMoreDiagrams(false);
      setIsLoading(false);
      return;
    }

    if (!options?.silent) setIsLoading(true);
    try {
      const offset = page !== undefined ? (page - 1) * limit : (isLoadMore ? diagramsRef.current.length : 0);
      const projIdParam = (projectId === null || projectId === 'null' || projectId === 'none') ? 'null' : projectId;
      const qParam = searchQuery ? `&q=${encodeURIComponent(searchQuery)}` : '';
      const publicParam = isPublic !== null ? `&is_public=${isPublic}` : '';
      const sourceParam = options?.sourceType ? `&source_type=${options.sourceType}` : '';
      const res = await apiFetch(`/api/diagrams?limit=${limit}&offset=${offset}&project_id=${projIdParam}${qParam}${publicParam}${sourceParam}`);
      if (res.ok) {
        let json;
        try {
          json = await res.json();
        } catch (e) {
          console.error('Failed to parse JSON response in fetchDiagrams', e);
          return;
        }
        const data = json.data !== undefined ? json.data : (Array.isArray(json) ? json : []);
        const total = json.total !== undefined ? json.total : (Array.isArray(data) ? data.length : 0);
        
        const diagramsList = (Array.isArray(data) ? data : []).map(normalizeDiagramRecord);
        if (isLoadMore) {
          setDiagrams(prev => [...prev, ...diagramsList]);
        } else {
          setDiagrams(prev => {
            const activeId = activeDiagramIdRef.current;
            if (activeId != null && !diagramsList.some(d => String(d.id) === String(activeId) || (d.uid && String(d.uid) === String(activeId)))) {
              const existing = prev.find(d => String(d.id) === String(activeId) || (d.uid && String(d.uid) === String(activeId)));
              if (existing) return [...diagramsList, existing];
            }
            return diagramsList;
          });
        }
        setDiagramsTotal(total);
        setHasMoreDiagrams((diagramsList.length + offset) < total);
      } else {
        const errText = await res.text();
        console.error(`Failed to fetch diagrams: ${res.status} ${res.statusText}`, errText);
      }
    } catch (err) {
      console.error('Error in fetchDiagrams:', err);
    } finally {
      setIsLoading(false);
    }
  }, []); 

  const createDiagram = async (name: string, projectId?: number | string | null) => {
    const effectiveProjectId = (projectId === 'none' || projectId === 'uncategorized') ? null : projectId;

    if (isGuestCheck()) {
      const newDiagram = {
        id: Math.random().toString(36).substring(2, 11),
        uid: crypto.randomUUID(),
        name,
        project_id: effectiveProjectId || null,
        dbml_source: '',
        is_deleted: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        entities: [],
        relationships: [],
        type: 'erd',
      } as Diagram & { type: string };
      await localPersistence.saveResource(newDiagram);
      setDiagrams(prev => [newDiagram, ...prev]);
      toast.success('Diagram created locally');
      return newDiagram;
    }

    try {
      const createUid = crypto.randomUUID();
      const res = await apiFetch('/api/diagrams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, project_id: effectiveProjectId, uid: createUid }),
      });
      if (res.ok) {
        const newDiagram = normalizeDiagramRecord(await res.json());
        if (!newDiagram.uid) {
          newDiagram.uid = createUid;
        }
        shown.showServer(DraftType.ERD, newDiagram.uid!, newDiagram);
        setDiagrams(prev => [newDiagram, ...prev]);
        toast.success('Diagram created successfully');
        return newDiagram;
      } else {
        const error = await res.json().catch(() => null);
        toastCreateError(error, 'Failed to create diagram');
      }
    } catch (err) {
      console.error('Error creating diagram:', err);
      toast.error('Error creating diagram');
    }
    return null;
  };

  const updateDiagram = async (id: number | string, name: string, options?: { silent?: boolean }) => {
    if (isGuestCheck()) {
      const diagram = await findGuestFile('erd', id);
      if (diagram) {
        diagram.name = name;
        diagram.updated_at = new Date().toISOString();
        await localPersistence.saveResource(diagram);
        setDiagrams(prev => prev.map(f => String(f.id) === String(id) || String(f.uid) === String(id) ? { ...f, name } : f));
        if (!options?.silent) toast.success('Diagram renamed locally');
      }
      return;
    }

    try {
      const diagram = diagramsRef.current.find(d => String(d.id) === String(id) || String(d.uid) === String(id));
      const identifier = diagram?.uid || id;
      const res = await apiFetch(`/api/diagrams/${identifier}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (res.ok) {
        setDiagrams(prev => prev.map(f => f.id === id ? { ...f, name } : f));
        if (!options?.silent) toast.success('Diagram renamed successfully');
      } else {
        toast.error('Failed to rename diagram');
      }
    } catch (err) {
      console.error('Error updating diagram:', err);
      toast.error('Error renaming diagram');
    }
  };

  const deleteDiagram = async (id: number | string) => {
    if (isGuestCheck()) {
      const diagram = await findGuestFile('erd', id);
      if (diagram) {
        diagram.is_deleted = true;
        diagram.deleted_at = new Date().toISOString();
        await localPersistence.saveResource(diagram);
        setDiagrams(prev => prev.filter(f => String(f.id) !== String(id) && String(f.uid) !== String(id)));
        setDiagramsTotal(prev => Math.max(0, prev - 1));
        if (activeDiagramId === id || String(activeDiagramId) === String(id)) setActiveDiagramId(null);
        toast.success('Diagram moved to local trash');
      }
      return !!diagram;
    }

    try {
      const diagram = diagramsRef.current.find(d => String(d.id) === String(id) || String(d.uid) === String(id));
      const identifier = diagram?.uid || id;
      const res = await apiFetch(`/api/diagrams/${identifier}`, { method: 'DELETE' });
      if (res.ok) {
        setDiagrams(prev => prev.filter(f => String(f.id) !== String(id) && String(f.uid) !== String(id)));
        setDiagramsTotal(prev => Math.max(0, prev - 1));
        if (String(activeDiagramId) === String(id)) setActiveDiagramId(null);
        toast.success('Diagram moved to trash');
        return true;
      } else {
        toast.error('Failed to delete diagram');
      }
    } catch (err) {
      console.error('Error deleting diagram:', err);
      toast.error('Error deleting diagram');
    }
  };

  const restoreDiagram = async (id: number | string) => {
    if (isGuestCheck()) {
      const diagram = await findGuestFile('erd', id);
      if (diagram) {
        diagram.is_deleted = false;
        diagram.deleted_at = undefined;
        await localPersistence.saveResource(diagram);
        setDiagrams(prev => prev.map(d => String(d.id) === String(id) || String(d.uid) === String(id) ? { ...d, is_deleted: false } : d));
        toast.success('Diagram restored locally');
      }
      return;
    }

    try {
      const diagram = diagramsRef.current.find(d => String(d.id) === String(id) || String(d.uid) === String(id));
      const identifier = diagram?.uid || id;
      const res = await apiFetch(`/api/diagrams/${identifier}/restore`, { method: 'POST' });
      if (res.ok) {
        // Optimistically update the state instead of full fetch to avoid losing other project data
        setDiagrams(prev => prev.map(d => String(d.id) === String(id) ? { ...d, is_deleted: false } : d));
        toast.success('Diagram restored successfully');
      } else {
        toast.error('Failed to restore diagram');
      }
    } catch (err) {
      toast.error('Error restoring diagram');
    }
  };

  const deleteDiagramPermanent = async (id: number | string) => {
    if (isGuestCheck()) {
      const diagram = await findGuestFile('erd', id);
      await localPersistence.deleteResource(diagram?.id ?? id);
      await localPersistence.clearDraft(DraftType.ERD, diagram?.uid ?? id); // ERD drafts are kept under the uid
      setDiagrams(prev => prev.filter(f => String(f.id) !== String(id) && String(f.uid) !== String(id)));
      toast.success('Diagram permanently deleted from local storage');
      return;
    }

    try {
      const diagram = diagramsRef.current.find(d => String(d.id) === String(id) || String(d.uid) === String(id));
      const identifier = diagram?.uid || id;
      const res = await apiFetch(`/api/diagrams/${identifier}/permanent`, { method: 'DELETE' });
      if (res.ok) {
        setDiagrams(prev => prev.filter(f => String(f.id) !== String(id) && String(f.uid) !== String(id)));
        toast.success('Diagram permanently deleted');
      } else {
        toast.error('Failed to permanently delete diagram');
      }
    } catch (err) {
      toast.error('Error permanently deleting diagram');
    }
  };

  const moveDiagramToProject = async (diagramId: number | string, projectId: number | string | null, options?: { silent?: boolean }) => {
    const effectiveProjectId = (projectId === 'none' || projectId === 'uncategorized') ? null : projectId;

    if (isGuestCheck()) {
      const diagram = await findGuestFile('erd', diagramId);
      if (diagram) {
        diagram.project_id = effectiveProjectId;
        await localPersistence.saveResource(diagram);
        setDiagrams(prev => prev.map(f => String(f.id) === String(diagramId) || String(f.uid) === String(diagramId) ? { ...f, project_id: effectiveProjectId } : f));
        if (!options?.silent) toast.success('Diagram moved to project locally');
        return true;
      }
      return false;
    }

    try {
      const diagram = diagramsRef.current.find(d => String(d.id) === String(diagramId) || String(d.uid) === String(diagramId));
      const identifier = diagram?.uid || diagramId;
      const res = await apiFetch(`/api/diagrams/${identifier}/project`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: effectiveProjectId }),
      });
      if (res.ok) {
        setDiagrams(prev => prev.map(f => String(f.id) === String(diagramId) || String(f.uid) === String(diagramId) ? { ...f, project_id: effectiveProjectId } : f));
        if (!options?.silent) toast.success('Diagram moved to project');
        return true;
      } else {
        toast.error('Failed to move diagram');
      }
    } catch (err) {
      console.error('Error moving diagram:', err);
      toast.error('Error moving diagram');
    }
  };

  /** The next canvas save continues the text of the content that was loaded, not that of the last save here (BUG-152). */
  const showDbmlSource = useCallback(({ id, uid, dbml_source: dbmlSource = '' }: Diagram) => {
    const keys = [id, uid].filter(key => key !== null && key !== undefined).map(String);
    for (const key of keys) {
      dbmlSourceRef.current[key] = dbmlSource;
      delete emptiedDbmlRef.current[key];
    }
    setDiagrams(prev => prev.map(diagram => keys.includes(String(diagram.uid)) || keys.includes(String(diagram.id)) ? withDbmlSource(diagram, dbmlSource) : diagram));
  }, []);

  const saveDiagram = useCallback(async (
    nodes: Node<Entity>[],
    edges: Edge[],
    viewport: Viewport,
    options?: { dbmlSource?: string | null },
  ) => {
    if (!activeDiagramId || (view !== 'erd' && view !== 'diagram')) return;
    const saveKey = String(activeDiagramId);
    const generation = (saveGenerationRef.current.get(saveKey) ?? 0) + 1;
    saveGenerationRef.current.set(saveKey, generation);
    savedCanvasRef.current = null;
    
    const { dbmlSource } = options || {};
    
    try {
      // DBML metadata must not be dropped by a save that runs before the parser loaded (BUG-032).
      if (!isDbmlCoreLoaded()) await loadDbmlCore();
      // Check if this is a production DB diagram
      const currentDiagram = diagramsRef.current.find(d => String(d.id) === String(activeDiagramId) || String(d.uid) === String(activeDiagramId));
      const diagramRecord = currentDiagram as any;
      const isProductionDb = diagramRecord?.source_connection_id
        ?? diagramRecord?.sourceConnectionId
        ?? ((diagramRecord?.source_type ?? diagramRecord?.sourceType) === 'production_db');
      const dbmlKeys = [activeDiagramId, currentDiagram?.uid, currentDiagram?.id]
        .filter((value): value is string | number => value !== null && value !== undefined)
        .map(String);
      const cachedDbmlSource = dbmlKeys.map(key => dbmlSourceRef.current[key]).find(value => value !== undefined);
      const nextSchemaFingerprint = schemaFingerprint(nodes, edges);
      const previousSchemaFingerprint = readDraftSchemaFingerprint((currentDiagram as any)?.data);
      const fallbackDbmlSource = cachedDbmlSource ?? currentDiagram?.dbml_source ?? currentDiagram?.dbmlSource ?? '';
      const lastDbmlSource = fallbackDbmlSource.trim() ? fallbackDbmlSource : emptiedDbmlRef.current[saveKey] ?? '';
      const knownDbmlSource = fallbackDbmlSource.trim() || hasTableOf(lastDbmlSource, nodes) ? lastDbmlSource : '';
      const shouldSyncDbmlWithCanvas = dbmlSource === undefined &&
        !!knownDbmlSource &&
        previousSchemaFingerprint !== nextSchemaFingerprint;
      const nextDbmlSource = dbmlSource ?? (
        shouldSyncDbmlWithCanvas
          ? syncDBMLWithCanvas(knownDbmlSource, nodes, edges)
          : fallbackDbmlSource
      );
      dbmlKeys.forEach(key => { dbmlSourceRef.current[key] = nextDbmlSource; });
      emptiedDbmlRef.current[saveKey] = dbmlSource === undefined && !nextDbmlSource.trim() ? lastDbmlSource : '';

      const shouldApplyDbmlMetadata = !isProductionDb && !!nextDbmlSource.trim() && (
        dbmlSource !== undefined ||
        nextDbmlSource !== fallbackDbmlSource ||
        nodes.some(node => !Array.isArray(node.data.constraints) || !Array.isArray(node.data.indexes))
      );
      const persistedNodes = shouldApplyDbmlMetadata
        ? applyDBMLMetadata(nodes, nextDbmlSource)
        : nodes;
      const persistedSchemaFingerprint = schemaFingerprint(persistedNodes, edges);
      
      let data: string;
      if (isProductionDb) {
        // Production DB: save only positions (lightweight format)
        const positions: Record<string, any> = {};
        nodes.forEach(n => {
          positions[n.id] = {
            x: n.position.x,
            y: n.position.y,
            color: (n.data as any)?.color,
            collapsed: (n.data as any)?.collapsed,
            hidden_columns: (n.data as any)?.hidden_columns,
            note: (n.data as any)?.note,
          };
        });
        data = JSON.stringify({ 
          nodes: positions, 
          viewport,
          _type: 'production_db_positions',
          dbml_source: nextDbmlSource,
          schema_fingerprint: nextSchemaFingerprint,
        });
      } else {
        // Scratch diagram: save full nodes + edges
        data = JSON.stringify({ nodes: persistedNodes, edges, viewport, dbml_source: nextDbmlSource, schema_fingerprint: persistedSchemaFingerprint });
      }
      
      const isSyncPending = !isGuestCheck();
      
      if (isGuestCheck()) {
        let diagram = await localPersistence.getResource(activeDiagramId);
        if (!diagram) {
          const allDiagrams = await localPersistence.getAllResources('erd');
          diagram = allDiagrams.find((d: any) => d.uid === activeDiagramId) || null;
        }
        if (diagram) {
          const entities: Entity[] = persistedNodes.map(n => ({
            ...n.data,
            x: n.position.x,
            y: n.position.y,
          })) as Entity[];

          const relationships = edges.map(edgeToRelationship);

          diagram.entities = entities;
          diagram.relationships = relationships;
          diagram.viewport_x = viewport.x;
          diagram.viewport_y = viewport.y;
          diagram.viewport_zoom = viewport.zoom;
          diagram.dbml_source = nextDbmlSource;
          diagram.updated_at = new Date().toISOString();
          await localPersistence.saveResource(diagram);
        } else {
          // Resource not found — create a new one from scratch (edge case: race condition
          // where the resource was created but not yet available in IndexedDB)
          const entities: Entity[] = persistedNodes.map(n => ({
            ...n.data,
            x: n.position.x,
            y: n.position.y,
          })) as Entity[];
          const relationships = edges.map(edgeToRelationship);
          const fallbackResource: any = {
            id: activeDiagramId,
            uid: activeDiagramId,
            name: 'ERD',
            project_id: null,
            is_deleted: false,
            type: 'erd',
            entities,
            relationships,
            viewport_x: viewport.x,
            viewport_y: viewport.y,
            viewport_zoom: viewport.zoom,
            dbml_source: nextDbmlSource,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          await localPersistence.saveResource(fallbackResource);
        }
      }

      setDiagrams(prev => prev.map((diagram: any) =>
        String(diagram.id) === String(activeDiagramId) || String(diagram.uid) === String(activeDiagramId)
          ? withDbmlSource(diagram, nextDbmlSource)
          : diagram
      ));

      if (saveGenerationRef.current.get(saveKey) !== generation) return;
      await shown.save(DraftType.ERD, activeDiagramId, data, isSyncPending);
      if (saveGenerationRef.current.get(saveKey) === generation) savedCanvasRef.current = { nodes, edges };
    } catch (err) {
      console.error('Error in local saveDiagram:', err);
      return false;
    }
  }, [activeDiagramId, view]);

  return {
    diagrams,
    setDiagrams,
    activeDiagramId,
    setActiveDiagramId,
    fetchDiagrams,
    createDiagram,
    updateDiagram,
    deleteDiagram,
    restoreDiagram,
    deleteDiagramPermanent,
    moveDiagramToProject,
    saveDiagram,
    showDbmlSource,
    isCanvasSaved,
    hasMoreDiagrams,
    diagramsTotal,
    isLoading
  };
}
