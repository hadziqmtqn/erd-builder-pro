import { useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { projectPath } from '@/hooks/useFileActions';
import type { DatabaseUse } from '@/lib/connections';
import { named, notify } from '@/lib/notify';
import { findAddableProject } from '@/lib/project-lookup';
import { preselectedProject } from '@/lib/sqlite-db-client';
import { markTrashed } from '@/lib/trashed-files';
import { NewDbClientForm } from './NewDbClientForm';

/** A file without a chosen Project goes here, as for the other file types (ERD-007.6). */
const DEFAULT_PROJECT = 'General';

interface NewDbClientDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Projects that the user can add files to. */
  projects: { id: number | string; name?: string | null }[];
  /** `none` while nothing was chosen. */
  projectId: string;
  onProjectChange: (projectId: string) => void;
  /** The Project of this name, which is made when there is none (BUG-134). */
  onProjectCreate: (name: string) => Promise<{ id: number | string } | null>;
}

/** Makes a DB Client in three clicks: a connection, a database on it, Create. Connections are added, edited and deleted here too. */
export function NewDbClientDialog({ open, onOpenChange, projects, projectId, onProjectChange, onProjectCreate }: NewDbClientDialogProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const stays = useRef<(reason: string) => boolean>(() => false);

  const general = findAddableProject(projects, DEFAULT_PROJECT);
  const chosen = preselectedProject(projectId, projects);
  const value = chosen === 'none' && general ? String(general.id) : chosen;
  const items = [...(general ? [] : [{ value: 'none', label: DEFAULT_PROJECT }]), ...projects.map(project => ({ value: String(project.id), label: project.name || 'Untitled' }))];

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
        <NewDbClientForm
          project={{ value, onChange: onProjectChange, items }} stays={stays} onClose={() => onOpenChange(false)}
          resolveProject={async () => value !== 'none' ? value : String((await onProjectCreate(DEFAULT_PROJECT).catch(() => null))?.id ?? '') || null}
          onCreated={onCreated} onDeleted={onDeleted}
        />
      </DialogContent>
    </Dialog>
  );
}
