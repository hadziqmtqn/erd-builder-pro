import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCompanionFiles } from '@/hooks/useCompanionFiles';
import type { CompanionType } from '@/lib/companion-files';

export type CompanionRequest = { type: CompanionType; editor: any; range: { from: number; to: number } };

const LABEL: Record<CompanionType, { one: string; many: string }> = {
  erd: { one: 'ERD', many: 'ERDs' },
  flowchart: { one: 'Flowchart', many: 'Flowcharts' },
  drawing: { one: 'Drawing', many: 'Drawings' },
};

interface CompanionPickerDialogProps {
  request: CompanionRequest;
  projectId: string | number | null | undefined;
  onClose: () => void;
  onOpen: (type: CompanionType, uid: string, title: string) => void;
}

/** The "Open preview" picker of a note: inserts a preview card for a file of the note's Project and opens it. */
export function CompanionPickerDialog({ request, projectId, onClose, onOpen }: CompanionPickerDialogProps) {
  const [selectedUid, setSelectedUid] = useState('');
  const { status, files } = useCompanionFiles(request.type, projectId);
  const label = LABEL[request.type];
  const selected = files.find(file => file.uid === selectedUid);

  const insert = () => {
    if (!selected) return;
    const inserted = request.editor.chain().focus().insertContentAt(request.range, [
      { type: 'companionReference', attrs: { targetType: request.type, targetUid: selected.uid, title: selected.title } },
      { type: 'paragraph' },
    ]).run();
    if (!inserted) {
      toast.error('Could not insert preview card');
      return;
    }
    onOpen(request.type, selected.uid, selected.title);
    onClose();
  };

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent size="sm">
        <DialogHeader><DialogTitle>Open {label.one} preview</DialogTitle></DialogHeader>
        <DialogBody className="space-y-4">
          {files.length > 0 ? (
            <Select value={selectedUid} onValueChange={value => setSelectedUid(value || '')}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a file from this project">{selected?.title}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {files.map(file => <SelectItem key={file.uid} value={file.uid}>{file.title}</SelectItem>)}
              </SelectContent>
            </Select>
          ) : status === 'loading' ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="size-4 animate-spin" /> Loading files…
            </p>
          ) : status === 'ready' ? (
            <p className="text-sm text-muted-foreground">No {label.many} in this Project yet.</p>
          ) : null}
          {status === 'error' && (
            <p className="text-sm text-destructive" role="alert">Could not load the files of this Project. Try again later.</p>
          )}
          <button
            type="button"
            className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
            disabled={!selected}
            onClick={insert}
          >Open preview</button>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
