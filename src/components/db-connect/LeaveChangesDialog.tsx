import ConfirmModal from '@/components/ConfirmModal';
import type { useLeaveChanges } from '@/hooks/useLeaveChanges';

interface LeaveChangesDialogProps {
  leave: ReturnType<typeof useLeaveChanges>;
  /** What was changed, such as "You changed 3 rows in produk. They are not in the database yet." */
  summary: string;
}

/** The question before the page changes while the database does not have every change yet. */
export function LeaveChangesDialog({ leave, summary }: LeaveChangesDialogProps) {
  return (
    <ConfirmModal
      isOpen={leave.isAsking}
      title="Save your changes before leaving?"
      message={summary}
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

/** What waits, and that the database does not have it. */
export function describeChanges({ table, rowCount, isNewRow, isRowChanged }: { table: string | null; rowCount: number; isNewRow: boolean; isRowChanged: boolean }): string {
  const name = table ?? 'this database';
  if (rowCount > 1) return `You changed ${rowCount} rows in ${name}. They are not in the database yet.`;
  if (rowCount === 0 && isRowChanged && isNewRow) return `You added a row to ${name}. It is not in the database yet.`;
  const changed = rowCount === 1 || isRowChanged ? `1 row in ${name}` : `the structure of ${name}`;
  return `You changed ${changed}. The change is not in the database yet.`;
}
