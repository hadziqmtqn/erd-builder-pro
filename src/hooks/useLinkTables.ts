import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { useEditorActive } from '@/contexts/FileSessionContext';
import { addIdColumn, applyLink, planLink, previewLink, primaryKeys, tidyColumnName } from '@/lib/link-tables';
import { firstStepText, nameStepText, refusedTableText, secondStepText } from '@/lib/link-tables-text';

type Canvas = { nodes: Node<Entity>[]; edges: Edge[] };
export interface LinkState {
  /** The table that was clicked first. */
  picked: string | null;
  /** The table that is pointed at, or has the keyboard focus. */
  over: string | null;
  /** The table that gets the link, while its new column still needs a name. */
  to: string | null;
  text: string;
}
const NOTHING_PICKED: LinkState = { picked: null, over: null, to: null, text: '' };

/** What a click on a table leads to: the next step, or 'connect' when it links that table. */
export function stepAfterPick(link: LinkState, id: string, hasParent: boolean): LinkState | 'connect' {
  if (link.to === id) return link;
  if (!link.picked || !hasParent) return { ...NOTHING_PICKED, picked: id };
  // While the name for one table is asked, another table has no preview yet, so the first click on it only shows that.
  // A double-click does not link a table to itself at once either: the second click shows what the next one does.
  if (link.to || (link.picked === id && link.over !== id)) return { ...NOTHING_PICKED, picked: link.picked, over: id };
  return 'connect';
}

interface LinkTablesParams extends Canvas {
  /** False while this file cannot be changed here. */
  canLink: boolean;
  fileId: string;
  /** Puts the canvas in the file as one change, so that one Undo takes all of it back. */
  onChange: (next: Canvas) => void;
  onLinked: (edgeId: string, hasNewName: boolean) => void;
}

const newId = () => Math.random().toString(36).substring(2, 11);
const tableAt = (target: EventTarget | null) => target instanceof Element ? target.closest('.react-flow__node')?.getAttribute('data-id') ?? null : null;

/**
 * Link tables (ERD-014.18): click the main table, then the table that belongs to it. Nothing but the last step changes the
 * file; until then the new column and line are only drawn (`preview`).
 */
export function useLinkTables({ nodes, edges, canLink, fileId, onChange, onLinked }: LinkTablesParams) {
  const editorActive = useEditorActive();
  const [link, setLink] = useState<LinkState | null>(null);
  const isOn = link !== null;
  /** A double-click links with its first click. Its second one must not open the table over the new relationship. */
  const endedByThisClick = useRef(false);
  useEffect(() => {
    const onClick = (event: MouseEvent) => { if (event.detail <= 1) endedByThisClick.current = false; };
    // After a link that was made with the keyboard, no second click follows.
    const onKeyDown = () => { endedByThisClick.current = false; };
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  const find = (id: string | null | undefined) => id ? nodes.find(node => node.id === id)?.data : undefined;
  const picked = find(link?.picked);
  const parent = picked && primaryKeys(picked).length === 1 ? picked : undefined;
  const childId = link && (link.to ?? link.over);
  const plan = useMemo(() => link?.picked && childId ? planLink({ nodes, edges }, link.picked, childId) : null, [nodes, edges, link?.picked, childId]);
  const typed = link?.to ? link.text : '';
  const preview = useMemo(() => plan && previewLink({ nodes, edges }, plan, typed), [nodes, edges, plan, typed]);
  const naming = link?.to && plan?.kind === 'ask' ? { plan, ...nameStepText(plan, link.text) } : null;

  const latest = useRef({ nodes, edges, link, parent, naming, onChange, onLinked });
  latest.current = { nodes, edges, link, parent, naming, onChange, onLinked };

  const start = useCallback(() => setLink(NOTHING_PICKED), []);
  const cancel = useCallback(() => setLink(null), []);

  // Another file is open, this one cannot be changed anymore, or what was clicked is gone.
  const isLost = isOn && (!canLink || Boolean(link.picked && !picked) || Boolean(link.to && !naming));
  useEffect(() => { if (isLost) setLink(null); }, [isLost]);
  useEffect(() => () => setLink(null), [fileId]);

  const connect = useCallback((parentId: string, id: string, name?: string) => {
    const { nodes, edges, onChange, onLinked } = latest.current;
    const next = planLink({ nodes, edges }, parentId, id);
    if (!next) return;
    if (next.kind === 'ask' && name === undefined) {
      setLink({ picked: parentId, over: null, to: id, text: '' });
      return;
    }
    const { edgeId, ...canvas } = applyLink({ nodes, edges }, next, newId(), name);
    endedByThisClick.current = true;
    setLink(null);
    onChange(canvas);
    onLinked(edgeId, next.kind === 'new');
  }, []);

  /** A click on a table, on the canvas or in the list. */
  const pick = useCallback((id: string) => {
    const { link, parent } = latest.current;
    if (!link) return;
    const next = stepAfterPick(link, id, Boolean(parent));
    if (next !== 'connect') setLink(next);
    else if (link.picked) connect(link.picked, id);
  }, [connect]);
  const point = useCallback((id: string) => setLink(link => link && !link.to && link.over !== id ? { ...link, over: id } : link), []);
  const leave = useCallback((id: string) => setLink(link => link && !link.to && link.over === id ? { ...link, over: null } : link), []);

  const setText = useCallback((text: string) => setLink(link => link && { ...link, text }), []);
  const saveName = useCallback(() => {
    const { link, naming } = latest.current;
    if (link?.picked && link.to && naming?.canLink) connect(link.picked, link.to, tidyColumnName(link.text));
  }, [connect]);
  const addId = useCallback(() => {
    const { nodes, edges, link, onChange } = latest.current;
    if (!link?.picked) return;
    const next = addIdColumn(nodes, link.picked, newId());
    if (next !== nodes) onChange({ nodes: next, edges });
  }, []);

  // Esc first leaves Link tables. What is open stays open.
  useEffect(() => {
    if (!isOn) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || !editorActive()) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]')) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOn, editorActive, cancel]);

  /**
   * For the element around the canvas. A finger has no hover, so it shows a preview only where a click does. It leaves the
   * table before its click arrives, so that must not take the preview back: the click decides by it.
   */
  const canvasProps = useMemo(() => isOn ? {
    'data-linking': '',
    onPointerOverCapture: (event: PointerEvent) => { const id = tableAt(event.target); if (id && event.pointerType !== 'touch') point(id); },
    onPointerOutCapture: (event: PointerEvent) => { const id = tableAt(event.target); if (id && event.pointerType !== 'touch' && id !== tableAt(event.relatedTarget)) leave(id); },
    onFocusCapture: (event: FocusEvent) => { const id = tableAt(event.target); if (id && event.target.matches(':focus-visible')) point(id); },
    onBlurCapture: (event: FocusEvent) => { const id = tableAt(event.target); if (id) leave(id); },
    onKeyDownCapture: (event: KeyboardEvent) => {
      const id = tableAt(event.target);
      if (!id || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) pick(id);
    },
    // The menu of a table would open over the step that is being done.
    onContextMenuCapture: (event: React.MouseEvent) => { event.preventDefault(); event.stopPropagation(); },
  } : {}, [isOn, leave, pick, point]);

  const text = !link ? null : naming ?? (parent ? secondStepText(parent, plan)
    : picked && (!link.over || link.over === link.picked) ? refusedTableText(picked)
      : firstStepText(nodes, edges, find(link.over)));

  /** What the tables look like meanwhile. */
  const marks = useMemo(() => link && new Map(nodes.map(({ id, data }) => {
    if (id === childId || (parent && id === link.picked)) return [id, 'erd-node-focus'] as const;
    return [id, !parent && primaryKeys(data).length > 1 ? 'erd-link-dim' : 'erd-link-target'] as const;
  })), [link, nodes, childId, parent]);

  return {
    isOn, start, cancel, pick, pointAt: (id: string, isOver: boolean) => isOver ? point(id) : leave(id), text, naming, typed: link?.text ?? '', setText, saveName,
    addId: picked && !parent && primaryKeys(picked).length === 0 && (!link?.over || link.over === link.picked) ? addId : undefined,
    preview, previewTableId: preview ? childId : null, marks, canvasProps,
    /** Whether a click on a table belongs to Link tables, also just after it ended. */
    takesClicks: useCallback(() => latest.current.link !== null || endedByThisClick.current, []),
  };
}
export type LinkTables = ReturnType<typeof useLinkTables>;
