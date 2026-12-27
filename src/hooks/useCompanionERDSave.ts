import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { Edge, Node, Viewport } from '@xyflow/react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import { syncDBMLWithCanvas } from '@/lib/dbml-canvas-sync';
import { loadDbmlCore, preloadDbmlCore } from '@/lib/dbml-core';
import { edgeToRelationship } from '@/lib/diagram-payload';
import { findGuestFile } from '@/lib/guest-files';
import { localPersistence } from '@/lib/localPersistence';
import type { Entity } from '@/types';

/** Saves the ERD next to a Note shortly after its last change. */
export function useCompanionERDSave(document: any, isGuest: boolean, viewportRef: RefObject<Viewport>) {
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dbmlRef = useRef<string>(document.dbml_source ?? document.dbmlSource ?? '');

  useEffect(preloadDbmlCore, []);

  return useCallback((nextNodes: Node<Entity>[], nextEdges: Edge[]) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const timer = saveTimer.current = setTimeout(async () => {
      // The DBML text belongs to the user: only what changed on the canvas is written again (BUG-173). The canvas is
      // saved without the parser too, with the text as it was.
      await loadDbmlCore().catch(() => null);
      if (saveTimer.current !== timer) return; // A later change saves the whole ERD.
      const dbmlSource = dbmlRef.current = syncDBMLWithCanvas(dbmlRef.current, nextNodes, nextEdges);
      const entities = nextNodes.map(node => ({ ...node.data, x: node.position.x, y: node.position.y }));
      const relationships = nextEdges.map(edgeToRelationship);
      try {
        if (isGuest) {
          const item = await findGuestFile('erd', document.uid ?? document.id);
          if (item) await localPersistence.saveResource({
            ...item,
            entities,
            relationships,
            data: null,
            dbml_source: dbmlSource,
            viewport_x: viewportRef.current.x,
            viewport_y: viewportRef.current.y,
            viewport_zoom: viewportRef.current.zoom,
            updated_at: new Date().toISOString(),
          });
        } else {
          const response = await apiFetch(`/api/diagrams/save/${document.uid ?? document.id}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ entities, relationships, viewport: viewportRef.current, data: null, dbmlSource }),
          });
          if (!response.ok) throw new Error();
        }
      } catch {
        toast.error('Could not save ERD changes');
      }
    }, 350);
  }, [document.id, document.uid, isGuest, viewportRef]);
}
