import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Ellipsis, FolderOpen, MessagesSquare, Plus, Share2, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { BottomSheet, BottomSheetItem, BottomSheetLabel, BottomSheetLine } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { usePageTools } from '@/contexts/PageToolsContext';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { requestCollaboration, useFileCollaboration } from '@/lib/file-collaboration';
import { requestProjectFiles, useHasProjectFiles } from '@/lib/project-files-request';
import type { FileAction } from '@/hooks/useFileActions';
import type { OpenFile } from '@/hooks/useOpenFile';
import { FileExport } from './FileExport';
import { TextStatsList } from './FileMenu';
import { CommentsCount } from './FileComments';

/** On a phone the name comes first: the sidebar with the pinned files is closed there. */
const inSheetOrder = (actions: FileAction[]): FileAction[] => {
  const pin = actions.filter(action => action.key === 'pin');
  const rest = actions.filter(action => action.key !== 'pin');
  return [...rest.filter(action => action.key === 'rename'), ...pin, ...rest.filter(action => action.key !== 'rename')];
};

/**
 * The only bar of an open file on a phone: the back arrow, the name with its status, and a menu that also has what the
 * top bar holds on a larger screen.
 */
export function FilePhoneBar({ file, status, actions, onShare, noteContent }: { file: OpenFile; status: ReactNode; actions: FileAction[]; onShare?: () => void; noteContent?: string }) {
  const navigate = useNavigate();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { assistant } = usePageTools();
  const { isOnline } = useWorkspace();
  const hasProjectFiles = useHasProjectFiles();
  const collaboration = useFileCollaboration(file.document?.uid);
  const run = (action?: () => void) => () => { setIsMenuOpen(false); action?.(); };
  return (
    <div className="pointer-events-auto flex h-14 shrink-0 items-center gap-1 border-b bg-pane px-2">
      <Button type="button" variant="ghost" className="size-11 rounded-full" aria-label="Back to Dashboard" onClick={() => navigate('/')}><ArrowLeft /></Button>
      <div className="grid min-w-0 flex-1">
        {file.name ? <h1 className="truncate text-sm font-medium">{file.name}</h1> : !file.failure && <Skeleton className="h-3.5 w-32" />}
        {status}
      </div>
      <CommentsCount fileId={file.document?.uid} className="h-11 gap-1 rounded-full px-2.5" />
      <FileExport file={file} className="h-11 px-3.5 pointer-coarse:h-11" />
      <Button type="button" variant="ghost" className="size-11 rounded-full" aria-label="More" aria-haspopup="dialog" aria-expanded={isMenuOpen} onClick={() => setIsMenuOpen(true)}><Ellipsis /></Button>
      <BottomSheet open={isMenuOpen} onOpenChange={setIsMenuOpen} title="More">
        {hasProjectFiles && <>
          <BottomSheetLabel>{file.projectName ? `${file.projectName}, all files` : 'All files'}</BottomSheetLabel>
          <BottomSheetItem icon={Plus} disabled={!isOnline} onClick={run(() => requestProjectFiles('new'))}>New file</BottomSheetItem>
          <BottomSheetItem icon={FolderOpen} onClick={run(() => requestProjectFiles('all'))}>Open file</BottomSheetItem>
        </>}
        {assistant && <BottomSheetItem icon={Sparkles} onClick={run(assistant.onToggle)}>AI Assistant</BottomSheetItem>}
        {collaboration && <BottomSheetItem icon={MessagesSquare} onClick={run(() => requestCollaboration({ fileId: file.document.uid, tab: 'discussions', anchor: null }))}
          end={collaboration.unread.discussions > 0 && <Badge variant="info">{collaboration.unread.discussions}</Badge>}>Discussions</BottomSheetItem>}
        {file.document && <>
          <BottomSheetLine />
          <BottomSheetLabel>{file.name}</BottomSheetLabel>
          {onShare && <BottomSheetItem icon={Share2} onClick={run(onShare)}>Share</BottomSheetItem>}
          {inSheetOrder(actions).map(action => action.key === 'stats'
            ? <TextStatsList key={action.key} content={noteContent} className="mx-3 my-2 grid gap-1.5 rounded-lg border p-3" />
            : <BottomSheetItem key={action.key} icon={action.icon} isDestructive={action.isDestructive} disabled={action.disabled} onClick={run(action.onSelect)}>{action.label}</BottomSheetItem>)}
        </>}
      </BottomSheet>
    </div>
  );
}
