import ConfirmModal from '@/components/ConfirmModal';

type ConfirmAction = null | 'records' | 'column' | 'index' | 'check';

type DataViewerConfirmModalProps = {
  action: ConfirmAction;
  onCancel: () => void;
  onDeleteRecords: (confirmation?: string) => unknown;
  onDeleteStructure: () => unknown;
  confirmationTarget?: string | null;
  recordCount?: number;
  tableName?: string | null;
  /** The indexes that are deleted together with the column. */
  droppedIndexes?: string[];
};

function deleteColumnMessage(droppedIndexes: string[]) {
  const message = 'This column and its data will be permanently deleted';
  if (droppedIndexes.length === 0) return `${message}.`;
  return droppedIndexes.length === 1
    ? `${message}, together with the UNIQUE index ${droppedIndexes[0]} that uses it.`
    : `${message}, together with the UNIQUE indexes ${droppedIndexes.join(', ')} that use it.`;
}

export function DataViewerConfirmModal({ action, onCancel, onDeleteRecords, onDeleteStructure, confirmationTarget, recordCount = 0, tableName, droppedIndexes = [] }: DataViewerConfirmModalProps) {
  const recordLabel = `${recordCount} record${recordCount === 1 ? '' : 's'}`;
  const noun = action === 'column' ? 'column' : action === 'check' ? 'check' : 'index';
  const word = action === 'records' ? confirmationTarget || undefined : undefined;
  return (
    <ConfirmModal
      isOpen={action !== null}
      title={action === 'records' ? `Delete ${recordLabel}?` : `Delete this ${noun}?`}
      message={action === 'records'
        ? `${recordLabel} selected in ${tableName || 'this table'} will be permanently deleted.`
        : action === 'column'
          ? deleteColumnMessage(droppedIndexes)
          : action === 'check'
            ? 'This check constraint will be permanently deleted.'
            : 'This index will be permanently deleted.'}
      confirmWord={word}
      confirmText={action === 'records' ? `Delete ${recordLabel}` : `Delete ${noun}`}
      runningText="Deleting…"
      onCancel={onCancel}
      onConfirm={action === 'records' ? () => onDeleteRecords(word) : onDeleteStructure}
    />
  );
}
