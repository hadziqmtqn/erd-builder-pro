import { useRef, useState } from 'react';
import { rebaseTable, same } from '@/lib/table-rebase';
import type { Entity } from '@/types';

type UpdateEntity = (entity: Entity, options?: { immediate?: boolean }) => void;

/**
 * The table editor's own copy of the selected table. Only this copy has a name that is still being typed, and an edit
 * that waits to be sent. When the table changes outside the editor (Undo, Redo, a reload), the copy follows it and
 * keeps just those edits, so that the next edit does not send an old version of the table back (BUG-174).
 */
export function useEditingEntity(selectedEntity: Entity | null, onUpdateEntity: UpdateEntity) {
  const [state, setState] = useState({ editingEntity: selectedEntity, base: selectedEntity });
  const current = state.base === selectedEntity ? state : { editingEntity: follow(state, selectedEntity), base: selectedEntity };
  if (current !== state) setState(current);
  const { editingEntity, base } = current;

  const latest = useRef({ selectedEntity, onUpdateEntity });
  latest.current = { selectedEntity, onUpdateEntity };
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setEditingEntity = (entity: Entity) => setState(previous => ({ ...previous, editingEntity: entity }));
  const cancelPendingSync = () => {
    if (syncTimer.current) clearTimeout(syncTimer.current);
  };

  /** Shows an edit and sends it. The table can change before that, so the edit goes on top of the version of that moment. */
  const syncWithParent = (updated: Entity, immediate: boolean = false) => {
    // Leaving an unchanged field is no edit, even where its handler fills in a default.
    if (!immediate && same(editingEntity, base)) return;
    const onLatest = () => {
      const { selectedEntity: table } = latest.current;
      return base && table?.id === updated.id ? rebaseTable(updated, base, table) : updated;
    };

    setEditingEntity(onLatest());
    if (!immediate) return latest.current.onUpdateEntity(onLatest());
    // Rapid edits, such as a drag in the color picker, are sent as one.
    cancelPendingSync();
    syncTimer.current = setTimeout(() => {
      const edited = onLatest();
      // Leaving a field in the meantime sends this edit too, and then there is nothing left to send.
      if (edited !== latest.current.selectedEntity) latest.current.onUpdateEntity(edited, { immediate: true });
    }, 300);
  };

  return { editingEntity, setEditingEntity, syncWithParent, cancelPendingSync };
}

/** The copy after the selected table changed: with its unsent edits, or a new copy when it is another table. */
function follow({ editingEntity, base }: { editingEntity: Entity | null; base: Entity | null }, selectedEntity: Entity | null) {
  return editingEntity && base && selectedEntity?.id === editingEntity.id
    ? rebaseTable(editingEntity, base, selectedEntity)
    : selectedEntity;
}
