import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { applyInsertBetween, clearParseCache, previewFlowchartContent, type FlowchartApplyResult } from '@/components/ai/actions/flowchartActions';
import { useAIAction } from '@/contexts/AIActionContext';
import { isPendingFlowchartTarget, PENDING_FLOWCHART_EVENT, PENDING_FLOWCHART_TARGET } from '@/lib/pending-flowchart';
import type { Flowchart } from '@/types';
import type { FlowchartContent } from './useFlowchartContent';

type Mode = 'append' | 'insert' | 'replace';

interface GeneratedFlowchartParams {
  content: FlowchartContent;
  activeFlowchart: Flowchart;
  saveFlowchart?: (flowchart: any) => Promise<any>;
  triggerDebouncedSync?: () => void;
  /** Not in the pane beside a Note, which is not the open file of the AI Assistant. */
  isEnabled: boolean;
  /** Generated content took the place of the canvas. */
  onShown: () => void;
}

/** Content from the AI Assistant: what it knows about the canvas, the preview before its answer is used, and files it made. */
export function useGeneratedFlowchart({ content, activeFlowchart, saveFlowchart, triggerDebouncedSync, isEnabled, onShown }: GeneratedFlowchartParams) {
  const { registerContentHandler, setActionContextData } = useAIAction();
  const { nodes, edges, nodesRef, edgesRef, isDraggingRef, isGeneratedRef, takeSnapshot, show, save, apply } = content;
  const [pending, setPending] = useState<(FlowchartApplyResult & { mode: Mode }) | null>(null);
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;

  // Not during a drag, when it would render the Assistant again on every frame.
  useEffect(() => {
    if (!isEnabled || isDraggingRef.current) return;
    const timer = setTimeout(() => setActionContextData({ nodes: nodesRef.current, edges: edgesRef.current }), 500);
    return () => clearTimeout(timer);
  }, [isEnabled, nodes, edges, nodesRef, edgesRef, isDraggingRef, setActionContextData]);

  useEffect(() => {
    if (!isEnabled) return;
    return registerContentHandler((text, strategy, actionId) => {
      try {
        const offer = (mode: Mode, result: FlowchartApplyResult | null) => {
          if (!result || result.nodes.length === 0) return false;
          setPending({ ...result, mode });
          return true;
        };
        if (actionId === 'flowchart-insert' && offer('insert', applyInsertBetween(nodesRef.current, edgesRef.current, text))) return;
        if (offer(actionId !== 'flowchart-import' && strategy === 'append' ? 'append' : 'replace', previewFlowchartContent(text))) return;
        toast.error('Could not parse flowchart data. The response may be too large or in an unsupported format.');
      } catch (error) {
        console.error('Flowchart content handler error:', error);
        toast.error('Failed to apply AI content to flowchart');
      }
    }, ['append', 'replace']);
  }, [isEnabled, registerContentHandler, nodesRef, edgesRef]);

  useEffect(() => {
    if (!isEnabled) return;
    const use = (key: string, message: string) => {
      const text = localStorage.getItem(key);
      if (!text) return;
      localStorage.removeItem(PENDING_FLOWCHART_TARGET);
      localStorage.removeItem(key);
      const result = previewFlowchartContent(text);
      if (!result || result.nodes.length === 0) return;
      isGeneratedRef.current = true;
      takeSnapshot(nodesRef.current, edgesRef.current);
      show(result.nodes, result.edges);
      // At once, or a reload would show an empty file.
      if (saveFlowchart) {
        saveFlowchart({ ...activeFlowchart, data: JSON.stringify({ nodes: result.nodes, edges: result.edges }) })
          .then(() => triggerDebouncedSync?.())
          .catch(error => console.error('Error saving generated flowchart:', error));
      } else void save(result.nodes, result.edges);
      // A pane that was open already keeps its old view, which can hide the new symbols.
      setTimeout(() => onShownRef.current(), 50);
      toast.success(message);
    };
    const consume = () => {
      // A stale hand-off must not land in whichever flowchart opens next.
      if (!isPendingFlowchartTarget(activeFlowchart, localStorage.getItem(PENDING_FLOWCHART_TARGET))) return;
      use('pending_create_flowchart_json', 'Applied generated architecture Flowchart to new canvas');
      use('pending_update_flowchart_json', 'Updated Flowchart with AI-generated content');
    };
    consume();
    // The target may already be open in a side-by-side pane, where no remount runs this effect again.
    window.addEventListener(PENDING_FLOWCHART_EVENT, consume);
    return () => window.removeEventListener(PENDING_FLOWCHART_EVENT, consume);
  }, [isEnabled, activeFlowchart, saveFlowchart, triggerDebouncedSync, takeSnapshot, show, save, nodesRef, edgesRef, isGeneratedRef]);

  const cancel = () => setPending(null);
  const confirm = (result: Pick<FlowchartApplyResult, 'nodes' | 'edges'>) => {
    void apply(result.nodes, result.edges);
    cancel();
    clearParseCache();
    requestAnimationFrame(() => requestAnimationFrame(onShown));
  };
  return { pending, confirm, cancel };
}
