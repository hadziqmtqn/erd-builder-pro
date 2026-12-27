import { useEffect, useRef, useState } from 'react';
import { useReactFlow, type Node } from '@xyflow/react';
import { toast } from 'sonner';
import { takeBackDuplicateNames } from '@/lib/column-names';
import { takeBackDuplicateTableName, tellDuplicateTableName } from '@/lib/table-names';
import { rebaseTable, same } from '@/lib/table-rebase';
import type { Entity } from '@/types';
import type { WaitingEditRef } from './useWaitingTableEdit';

type UpdateEntity = (entity: Entity, options?: { immediate?: boolean }) => void | Promise<void | boolean>;

const tell = {
  table: tellDuplicateTableName,
  column: (name: string) => toast.error(`Column name "${name}" already exists in this table`),
};

/**
 * The table editor's own copy of the selected table. Only this copy has a name that is still being typed, and an edit
 * that waits to be sent. When the table changes outside the editor (Undo, Redo, a reload), the copy follows it and
 * keeps just those edits, so that the next edit does not send an old version of the table back (BUG-174).
 * `waitingEditRef` lets the app send the waiting edit before it leaves the file (BUG-183).
 */
export function useEditingEntity(selectedEntity: Entity | null, onUpdateEntity: UpdateEntity, waitingEditRef?: WaitingEditRef) {
  const [state, setState] = useState({ editingEntity: selectedEntity, base: selectedEntity });
  const current = state.base === selectedEntity ? state : { editingEntity: follow(state, selectedEntity), base: selectedEntity };
  if (current !== state) setState(current);
  const { editingEntity, base } = current;

  const latest = useRef({ selectedEntity, onUpdateEntity });
  latest.current = { selectedEntity, onUpdateEntity };
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { getNodes } = useReactFlow<Node<Entity>>();

  const setEditingEntity = (entity: Entity) =>
    setState(previous => previous.editingEntity === entity ? previous : { ...previous, editingEntity: entity });
  const cancelPendingSync = () => {
    if (syncTimer.current) clearTimeout(syncTimer.current);
    if (waitingEditRef) waitingEditRef.current = null;
  };
  // A closed editor no longer follows the table, so its edit goes out while it closes.
  useEffect(() => () => { void waitingEditRef?.current?.(); }, [waitingEditRef]);

  /** Takes back each new name that another table on this canvas, or another column of the table, has. */
  const takeBackNames = (edited: Entity, canvas: Entity, onRefused?: typeof tell) =>
    takeBackDuplicateNames(takeBackDuplicateTableName(edited, getNodes(), onRefused?.table), canvas, onRefused?.column);

  /**
   * Shows an edit and sends it. The table can change before that, so the edit goes on top of the version of that moment.
   * A new name that another column (BUG-175) or another table (BUG-176) has never goes out.
   */
  const syncWithParent = (draft: Entity, immediate: boolean = false) => {
    if (!editingEntity || !base) return;
    const updated = takeBackNames(draft, base, tell);
    // Leaving a field that is unchanged, or whose name was refused, is no edit, even where its handler fills in a default.
    if (!immediate && same(takeBackNames(editingEntity, base), base)) return setEditingEntity(base);
    const onLatest = () => {
      const { selectedEntity: table } = latest.current;
      if (table?.id !== updated.id) return updated;
      return takeBackNames(rebaseTable(updated, base, table), table, tell);
    };

    setEditingEntity(onLatest());
    if (!immediate) return latest.current.onUpdateEntity(onLatest());
    // Rapid edits, such as a drag in the color picker, are sent as one.
    cancelPendingSync();
    const send = () => {
      cancelPendingSync();
      const edited = onLatest();
      // Leaving a field in the meantime sends this edit too, and then there is nothing left to send.
      if (edited !== latest.current.selectedEntity) return latest.current.onUpdateEntity(edited, { immediate: true });
    };
    syncTimer.current = setTimeout(send, 300);
    if (waitingEditRef) waitingEditRef.current = send;
  };

  return { editingEntity, setEditingEntity, syncWithParent, cancelPendingSync };
}

/** The copy after the selected table changed: with its unsent edits, or a new copy when it is another table. */
function follow({ editingEntity, base }: { editingEntity: Entity | null; base: Entity | null }, selectedEntity: Entity | null) {
  return editingEntity && base && selectedEntity?.id === editingEntity.id
    ? rebaseTable(editingEntity, base, selectedEntity)
    : selectedEntity;
}
