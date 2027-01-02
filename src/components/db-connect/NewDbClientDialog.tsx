import { useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { projectPath } from '@/hooks/useFileActions';
import type { FileProjectOptions } from '@/hooks/useFileProject';
import type { DatabaseUse } from '@/lib/connections';
import { named, notify } from '@/lib/notify';
import { markTrashed } from '@/lib/trashed-files';
import { NewDbClientForm } from './NewDbClientForm';

interface NewDbClientDialogProps extends FileProjectOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Makes a DB Client in three clicks: a connection, a database on it, Create. Connections are added, edited and deleted here too. */
export function NewDbClientDialog({ open, onOpenChange, ...projects }: NewDbClientDialogProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const stays = useRef<(reason: string) => boolean>(() => false);

  const openFile = (uid: string) => navigate(`/db-client/${uid}`);
  const onCreated = ({ uid, name }: { uid: string; name: string }, isOpen: boolean) => {
    // The lists of files load again, so the new one is in them.
    markTrashed(`db-client:${uid}`, false);
    if (!isOpen) return void notify.success(named(name, 'created'), { action: { label: 'Open', onClick: () => openFile(uid) } });
    onOpenChange(false);
    openFile(uid);
  };
  const onDeleted = (files: DatabaseUse[]) => {
    for (const file of files) markTrashed(`db-client:${file.uid}`, true);
    const openOne = files.find(file => location.pathname === `/db-client/${file.uid}`);
    if (openOne) navigate(projectPath(openOne.project as Parameters<typeof projectPath>[0]), { replace: true });
  };

  return (
    <Dialog open={open} onOpenChange={(next, { reason }) => { if (next || !stays.current(reason)) onOpenChange(next); }}>
      <DialogContent size="3xl" className="h-155 max-md:h-dvh max-md:max-h-none max-md:max-w-none max-md:rounded-none">
        <NewDbClientForm {...projects} stays={stays} onClose={() => onOpenChange(false)} onCreated={onCreated} onDeleted={onDeleted} />
      </DialogContent>
    </Dialog>
  );
}
