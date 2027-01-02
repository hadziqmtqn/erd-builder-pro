import { Eye, MessageCircle, X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { isFileCreator, readOnlyNotice } from '@/lib/fileOwnership';

export interface FileAccess { label: string; detail: string; icon: typeof Eye }

/** Why the user cannot edit a file; null for a file that they can edit (BUG-023). */
export function useFileAccess(document: any): FileAccess | null {
  const { isReadOnlyFile, getFileAccessRole, user } = useWorkspace();
  if (!document || !isReadOnlyFile(document)) return null;
  const notice = readOnlyNotice(
    getFileAccessRole(document),
    document.user?.name || document.user?.email || 'another member',
    isFileCreator(document, user?.id),
  );
  if (!notice) return null;
  const [label, ...detail] = notice.split(' · ');
  return { label, detail: detail.join(' · '), icon: label === 'View only' ? Eye : MessageCircle };
}

/** The reason takes the place of the save status, because there is nothing to save. It opens and closes the explanation. */
export function FileAccessBadge({ access, isOpen, onToggle }: { access: FileAccess; isOpen: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-expanded={isOpen} title={isOpen ? 'Hide the explanation' : 'What does this mean?'} onClick={onToggle}
      className="flex h-6 w-fit shrink-0 cursor-pointer items-center gap-1.25 rounded-full border border-input px-2 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
      <access.icon aria-hidden="true" className="size-3.5" />{access.label}
    </button>
  );
}

export function FileAccessNotice({ access, canDuplicate, onDuplicate, onHide }: { access: FileAccess; canDuplicate: boolean; onDuplicate: () => void; onHide: () => void }) {
  return (
    <Alert icon={access.icon} className="pointer-events-auto min-h-10 items-center rounded-full py-1 pr-1.5 max-md:rounded-2xl [&>svg]:mt-0">
      <p className="min-w-0 flex-1"><span className="font-medium">{access.label}.</span> <span className="text-muted-foreground">{access.detail}</span></p>
      {canDuplicate && <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" onClick={onDuplicate}>Duplicate to edit</Button>}
      <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Hide this message" title="Hide" onClick={onHide}><X /></Button>
    </Alert>
  );
}
