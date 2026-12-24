import { useEffect, type RefObject } from 'react';
import type { Edge, Node, Viewport } from '@xyflow/react';
import { erdCanvasFromDiagram } from '../lib/erd-canvas-data';
import { readSavedViewport } from '../lib/erd-viewport';
import type { Entity } from '../types';

/** Draws the diagram of a public link; `diagram` is null everywhere else. */
export function usePublicErdCanvas(
  diagram: any,
  setNodes: (nodes: Node<Entity>[]) => void,
  setEdges: (edges: Edge[]) => void,
  viewportRef: RefObject<Viewport>,
) {
  useEffect(() => {
    if (!diagram) return;
    const viewport = readSavedViewport(diagram);
    if (viewport) viewportRef.current = viewport;
    const canvas = erdCanvasFromDiagram(diagram);
    setNodes(canvas.nodes);
    setEdges(canvas.edges);
  }, [diagram, setNodes, setEdges, viewportRef]);
}
