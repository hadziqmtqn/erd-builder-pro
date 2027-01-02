import { FileTypeIcon } from '@/components/FileTypeIcon';
import { ListedFileContextMenu, ListedFileMenu } from '@/components/file-row/ListedFileMenu';
import { FILE_KIND } from '@/components/file-tabs/types';
import type { FileAction } from '@/hooks/useFileActions';
import { longFileTime } from '@/lib/file-time';
import { fileKey, type ListedFile } from '@/lib/listed-file';
import { timeInSentence, type FileListProps } from './project-file';
import { FileLinesSkeleton } from './skeletons';

interface ProjectFileLinesProps extends FileListProps {
  isLoading: boolean;
  actionsOf: (file: ListedFile) => FileAction[];
}

/** The list on a phone, where a table would be cut off: the type and the time stand under the name. */
export function ProjectFileLines({ files, isLoading, actionsOf, onOpen }: ProjectFileLinesProps) {
  return (
    <ul aria-label="Files" aria-busy={isLoading || undefined} className="shrink-0 divide-y divide-border overflow-hidden rounded-xl bg-card shadow-card ring-1 ring-border">
      {isLoading ? <FileLinesSkeleton rows={8} /> : files.map(file => {
        const actions = actionsOf(file);
        const time = timeInSentence(longFileTime(file.updatedAt));
        return (
          <ListedFileContextMenu key={fileKey(file)} name={file.title} actions={actions} render={<li className="flex min-w-0 items-center pr-1.5" />}>
            <button type="button" onClick={() => onOpen(file)} className="flex min-h-15 min-w-0 flex-1 cursor-pointer items-center gap-3 pl-3.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/55 focus-visible:ring-inset">
              <FileTypeIcon type={file.type} className="size-4.5" />
              <span className="grid min-w-0 gap-0.5"><span className="truncate text-sm font-medium">{file.title}</span><span className="truncate text-[13px] text-muted-foreground">{[FILE_KIND[file.type], time].filter(Boolean).join(', ')}</span></span>
            </button>
            <ListedFileMenu name={file.title} actions={actions} className="size-11" />
          </ListedFileContextMenu>
        );
      })}
    </ul>
  );
}
