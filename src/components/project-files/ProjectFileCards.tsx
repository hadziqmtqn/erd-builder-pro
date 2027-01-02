import { FileTypeIcon } from '@/components/FileTypeIcon';
import { ListedFileContextMenu, ListedFileMenu } from '@/components/file-row/ListedFileMenu';
import type { FileAction } from '@/hooks/useFileActions';
import { longFileTime } from '@/lib/file-time';
import { fileKey, type ListedFile } from '@/lib/listed-file';
import { FileThumbnail } from './FileThumbnail';
import type { FileListProps } from './project-file';
import { FileCardsSkeleton } from './skeletons';

interface ProjectFileCardsProps extends FileListProps {
  isLoading: boolean;
  actionsOf: (file: ListedFile) => FileAction[];
}

export function ProjectFileCards({ files, isLoading, actionsOf, onOpen }: ProjectFileCardsProps) {
  return (
    <ul aria-label="Files" aria-busy={isLoading || undefined} className="grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {isLoading ? <FileCardsSkeleton cards={8} /> : files.map(file => {
        const actions = actionsOf(file);
        return (
          <ListedFileContextMenu key={fileKey(file)} name={file.title} actions={actions} render={<li className="relative min-w-0" />}>
            <button type="button" title={file.title} onClick={() => onOpen(file)}
              className="tap-beside-action block w-full cursor-pointer rounded-xl bg-card text-left shadow-card ring-1 ring-border transition-shadow outline-none hover:ring-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/55">
              <span className="block p-1.75 pb-0"><FileThumbnail type={file.type} className="h-32 rounded-tile" /></span>
              <span className="flex items-center gap-2.5 py-3 pr-11 pl-3">
                <FileTypeIcon type={file.type} />
                <span className="grid min-w-0"><span className="truncate text-sm font-medium">{file.title}</span><span className="truncate text-[13px] text-muted-foreground">{longFileTime(file.updatedAt) || '—'}</span></span>
              </span>
            </button>
            <ListedFileMenu name={file.title} actions={actions} className="absolute right-2 bottom-4 z-10 pointer-coarse:right-0.5 pointer-coarse:bottom-2 pointer-coarse:size-11" />
          </ListedFileContextMenu>
        );
      })}
    </ul>
  );
}
