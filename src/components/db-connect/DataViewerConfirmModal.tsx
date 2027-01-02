import ConfirmModal from '@/components/ConfirmModal';
import { useEffect, useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DestructiveConfirmationField } from './DestructiveConfirmationField';

type ConfirmAction = null | 'records' | 'column' | 'index' | 'check';

type DataViewerConfirmModalProps = {
  action: ConfirmAction;
  onCancel: () => void;
  onDeleteRecords: (confirmation?: string) => void;
  onDeleteStructure: () => void;
  confirmationTarget?: string | null;
  recordCount?: number;
  tableName?: string | null;
  /** The indexes that are deleted together with the column. */
  droppedIndexes?: string[];
  /** The columns MySQL leaves in a composite primary key after the column is deleted. */
  remainingPrimaryKey?: string[];
};

function deleteColumnMessage(droppedIndexes: string[], remainingPrimaryKey: string[]) {
  const message = 'This column and its data will be permanently deleted';
  const indexMessage = droppedIndexes.length === 0
    ? `${message}.`
    : droppedIndexes.length === 1
      ? `${message}, together with the UNIQUE index ${droppedIndexes[0]} that uses it.`
      : `${message}, together with the UNIQUE indexes ${droppedIndexes.join(', ')} that use it.`;
  if (remainingPrimaryKey.length === 0) return indexMessage;
  return `${indexMessage} The primary key of this table becomes (${remainingPrimaryKey.join(', ')}).`;
}

export function DataViewerConfirmModal({ action, onCancel, onDeleteRecords, onDeleteStructure, confirmationTarget, recordCount = 0, tableName, droppedIndexes = [], remainingPrimaryKey = [] }: DataViewerConfirmModalProps) {
  const [confirmation, setConfirmation] = useState('');
  const recordLabel = `${recordCount} record${recordCount === 1 ? '' : 's'}`;
  const recordsMessage = `${recordLabel} selected in ${tableName || 'this table'} will be permanently deleted.`;
  useEffect(() => setConfirmation(''), [action]);
  if (action === 'records' && confirmationTarget) return (
    <AlertDialog open onOpenChange={open => !open && onCancel()}>
      <AlertDialogContent size="sm"><AlertDialogHeader><AlertDialogTitle>Delete Records</AlertDialogTitle></AlertDialogHeader>
        <AlertDialogBody className="space-y-3"><p className="text-sm text-muted-foreground">{recordsMessage}</p><DestructiveConfirmationField expected={confirmationTarget} value={confirmation} onChange={setConfirmation} /></AlertDialogBody>
        <AlertDialogFooter><AlertDialogCancel onClick={onCancel}>Cancel</AlertDialogCancel><AlertDialogAction className="bg-destructive hover:bg-destructive/90" disabled={confirmation !== confirmationTarget} onClick={() => onDeleteRecords(confirmation)}>Delete {recordLabel}</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return (
    <ConfirmModal
      isOpen={action !== null}
      title={action === 'records' ? 'Delete Records' : action === 'column' ? 'Delete Column' : action === 'check' ? 'Delete Check' : 'Delete Index'}
      message={action === 'records'
        ? recordsMessage
        : action === 'column'
          ? deleteColumnMessage(droppedIndexes, remainingPrimaryKey)
          : action === 'check'
            ? 'This check constraint will be permanently deleted.'
            : 'This index will be permanently deleted.'}
      confirmText={action === 'records' ? `Delete ${recordLabel}` : 'Delete'}
      onCancel={onCancel}
      onConfirm={action === 'records' ? onDeleteRecords : onDeleteStructure}
    />
  );
}
