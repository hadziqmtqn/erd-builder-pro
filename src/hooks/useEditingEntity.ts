import { useEffect, useRef, useState } from 'react';
import { useReactFlow, type Node } from '@xyflow/react';
import { toast } from 'sonner';
import { takeBackDuplicateNames } from '@/lib/column-names';
import { takeBackDuplicateTableName, takeBackEmptyNames, tellDuplicateTableName } from '@/lib/table-names';
import { looksSame, rebaseTable, same } from '@/lib/table-rebase';
import type { Entity } from '@/types';
import type { WaitingEditRef } from './useWaitingTableEdit';

type UpdateEntity = (entity: Entity, options?: { immediate?: boolean }) => void | Promise<void | boolean>;

/** A name that was taken back, as it was typed. Without `columnId` it is the name of the table. */
export interface RefusedName { tableId: string; columnId?: string; name: string }

const editAgain = (refused: RefusedName, onEditAgain: (refused: RefusedName) => void) => ({
  id: `refused-name:${refused.tableId}`,
  action: { label: 'Edit again', onClick: () => onEditAgain(refused) },
});
/** The messages for a refused name. With `onEditAgain` they have a button that brings the typed name back in its field. */
const messages = (tableId: string, onEditAgain?: (refused: RefusedName) => void) => ({
  table: (name: string): unknown => onEditAgain
    ? tellDuplicateTableName(name, editAgain({ tableId, name }, onEditAgain))
    : tellDuplicateTableName(name),
  column: (name: string, columnId?: string): unknown => {
    const message = `Column name "${name}" already exists in this table`;
    return onEditAgain ? toast.error(message, editAgain({ tableId, columnId, name }, onEditAgain)) : toast.error(message);
  },
});

/**
 * The table editor's own copy of the selected table. Only this copy has a name that is still being typed, and an edit
 * that waits to be sent. When the table changes outside the editor (Undo, Redo, a reload), the copy follows it and
 * keeps just those edits, so that the next edit does not send an old version of the table back (BUG-174).
 * `sharedWaitingEditRef` lets the app send the waiting edit before it leaves the file (BUG-183), also text that is still
 * being typed (BUG-188). `onEditAgain` is called from the message about a refused name.
 */
export function useEditingEntity(
  selectedEntity: Entity | null, onUpdateEntity: UpdateEntity, sharedWaitingEditRef?: WaitingEditRef, onEditAgain?: (refused: RefusedName) => void,
) {
  const tell = messages(selectedEntity?.id ?? '', onEditAgain);
  const [state, setState] = useState({ editingEntity: selectedEntity, base: selectedEntity });
  const current = state.base === selectedEntity ? state : { editingEntity: follow(state, selectedEntity), base: selectedEntity };
  if (current !== state) setState(current);
  const { editingEntity, base } = current;

  const latest = useRef({ selectedEntity, onUpdateEntity });
  latest.current = { selectedEntity, onUpdateEntity };
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typedEditRef = useRef<WaitingEditRef['current']>(null);
  const typedLeftRef = useRef<Entity | null>(null);
  const ownWaitingEditRef: WaitingEditRef = useRef(null);
  const waitingEditRef = sharedWaitingEditRef ?? ownWaitingEditRef;
  const { getNodes } = useReactFlow<Node<Entity>>();

  const setEditingEntity = (entity: Entity) =>
    setState(previous => previous.editingEntity === entity ? previous : { ...previous, editingEntity: entity });
  const cancelPendingSync = () => {
    if (syncTimer.current) clearTimeout(syncTimer.current);
    waitingEditRef.current = null;
  };
  const forgetTypedEdit = () => {
    if (waitingEditRef.current === typedEditRef.current) waitingEditRef.current = null;
  };
  const sendWaitingEdit = () => { void waitingEditRef.current?.(); };
  // A closed editor no longer follows the table, so its edit goes out while it closes.
  useEffect(() => () => { void waitingEditRef.current?.(); }, [waitingEditRef]);
  // Text that was put back as it was is no edit.
  useEffect(() => {
    if (same(editingEntity, base) || (base && typedLeftRef.current && looksSame(typedLeftRef.current, base))) forgetTypedEdit();
  }, [editingEntity, base]);

  /** Takes back each new name that another table on this canvas, or another column of the table, has. */
  const takeBackNames = (edited: Entity, canvas: Entity, onRefused?: typeof tell) =>
    takeBackDuplicateNames(takeBackDuplicateTableName(edited, getNodes(), onRefused?.table), canvas,
      onRefused && (name => onRefused.column(name, renamedColumn(edited, canvas, name)?.id)));

  /**
   * Whether leaving a field changes nothing: its text is as it was, also after `left`, what its handler makes of it, has
   * lost the spaces around it, or its name was taken back.
   */
  const isNoEdit = (shown: Entity, left: Entity, canvas: Entity) =>
    same(takeBackNames(shown, canvas), canvas) || looksSame(left, canvas);

  /** An edit on top of the version of this moment. */
  const onLatest = (edited: Entity, onRefused = tell) => {
    const { selectedEntity: table } = latest.current;
    if (!base || table?.id !== edited.id) return edited;
    return takeBackNames(rebaseTable(edited, base, table), table, onRefused);
  };

  /**
   * Shows an edit and sends it. The table can change before that, so the edit goes on top of the version of that moment.
   * A new name that another column (BUG-175) or another table (BUG-176) has never goes out.
   */
  const syncWithParent = (draft: Entity, immediate: boolean = false) => {
    if (!editingEntity || !base) return;
    // The text no longer waits: leaving its field sends it here.
    if (!immediate) forgetTypedEdit();
    const updated = takeBackNames(draft, base, tell);
    // Leaving a field that is unchanged, or whose name was refused, is no edit, even where its handler fills in a default.
    if (!immediate && isNoEdit(editingEntity, updated, base)) return setEditingEntity(base);

    setEditingEntity(onLatest(updated));
    if (!immediate) return latest.current.onUpdateEntity(onLatest(updated));
    // Rapid edits, such as a drag in the color picker, are sent as one.
    cancelPendingSync();
    const send = () => {
      if (syncTimer.current) clearTimeout(syncTimer.current);
      // Text that was typed after the click still waits.
      if (waitingEditRef.current === send) waitingEditRef.current = null;
      const edited = onLatest(updated);
      // Leaving a field in the meantime sends this edit too, and then there is nothing left to send.
      if (edited !== latest.current.selectedEntity) return latest.current.onUpdateEntity(edited, { immediate: true });
    };
    syncTimer.current = setTimeout(send, 300);
    waitingEditRef.current = send;
  };

  /**
   * Shows text that is still being typed. `left` is the edit that leaving the field makes of it. A field that is removed
   * never loses the focus, so whatever removes it sends that edit (BUG-188): it is the same as a click outside the field,
   * but an emptied name does not go out. In a hidden tab the field stays, so only the edit is sent: the text is not
   * changed, and a name that cannot be used keeps waiting, without a message, until its field is left.
   */
  const typeText = (typed: Entity, left: Entity = typed) => {
    setEditingEntity(typed);
    if (!base) return;
    typedLeftRef.current = left;
    waitingEditRef.current = typedEditRef.current = ({ keepsTyping = false } = {}) => {
      const { selectedEntity: table } = latest.current;
      const named = takeBackEmptyNames(left, base);
      let keepsWaiting = keepsTyping && !same(named, left);
      const keepWaiting = () => { keepsWaiting = true; };
      const onRefused = keepsTyping ? { table: keepWaiting, column: keepWaiting } : tell;
      const updated = takeBackNames(named, base, onRefused);
      // As in `syncWithParent`: a name that was taken back is no edit.
      const edited = isNoEdit(takeBackEmptyNames(typed, base), updated, base) && table ? table : onLatest(updated, onRefused);
      if (!keepsWaiting) cancelPendingSync();
      if (!keepsTyping && table?.id === updated.id) setEditingEntity(edited);
      if (!same(edited, table)) return latest.current.onUpdateEntity(edited, { immediate: true });
    };
  };

  return { editingEntity, setEditingEntity, typeText, syncWithParent, cancelPendingSync, sendWaitingEdit };
}

const renamedColumn = (edited: Entity, canvas: Entity, name: string) => edited.columns.find(column =>
  column.name.trim() === name && canvas.columns.find(({ id }) => id === column.id)?.name !== column.name);

/** The copy after the selected table changed: with its unsent edits, or a new copy when it is another table. */
function follow({ editingEntity, base }: { editingEntity: Entity | null; base: Entity | null }, selectedEntity: Entity | null) {
  return editingEntity && base && selectedEntity?.id === editingEntity.id
    ? rebaseTable(editingEntity, base, selectedEntity)
    : selectedEntity;
}
