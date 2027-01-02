import ConfirmModal from '@/components/ConfirmModal';
import type { useLeaveChanges } from '@/hooks/useLeaveChanges';

interface LeaveChangesDialogProps {
  leave: ReturnType<typeof useLeaveChanges>;
  /** What was changed, such as "You changed 3 rows in produk." */
  summary: string;
}

/** The question before the page changes while the database does not have every change yet. */
export function LeaveChangesDialog({ leave, summary }: LeaveChangesDialogProps) {
  return (
    <ConfirmModal
      isOpen={leave.isAsking}
      title="Save your changes before leaving?"
      message={`${summary} That is not in the database yet.`}
      variant="info"
      confirmText="Save changes"
      runningText="Saving…"
      failure={{ title: 'Your changes were not saved' }}
      alternative={{ label: 'Discard changes', onSelect: leave.discard }}
      cancelText="Keep editing"
      onConfirm={leave.save}
      onCancel={leave.stay}
    />
  );
}

/** One sentence about the changes that wait. */
export function describeChanges({ table, rowCount, isNewRow, isRowChanged }: { table: string | null; rowCount: number; isNewRow: boolean; isRowChanged: boolean }): string {
  const name = table ?? 'this database';
  if (rowCount > 0) return `You changed ${rowCount} ${rowCount === 1 ? 'row' : 'rows'} in ${name}.`;
  if (isRowChanged) return isNewRow ? `You added a row to ${name}.` : `You changed 1 row in ${name}.`;
  return `You changed the structure of ${name}.`;
}
