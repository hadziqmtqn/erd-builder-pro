import { useEffect, useState } from 'react';
import { BottomSheet, BottomSheetItem, BottomSheetLabel } from '@/components/ui/bottom-sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { FILE_TYPE_LOOK } from '@/lib/file-type-look';
import { onProjectFilesRequest, type ProjectFilesList } from '@/lib/project-files-request';
import { OtherFilesList } from './OtherFiles';
import { FILE_KIND, NEW_FILE_TYPES, type NewFileType, type ProjectTab } from './types';

/** A phone has no tabs: the menu of a file opens these two lists instead. */
export function ProjectFileSheets({ projectName, files, isOpen, onPick, onSeeAll, onCreate }: {
  projectName: string; files: readonly ProjectTab[]; isOpen: (file: ProjectTab) => boolean;
  onPick: (file: ProjectTab) => void; onSeeAll: () => void;
  /** Left out while a file cannot be created, such as without a connection. */
  onCreate?: (type: NewFileType) => void;
}) {
  const isPhone = useIsMobile();
  const [list, setList] = useState<ProjectFilesList | null>(null);
  useEffect(() => onProjectFilesRequest(setList), []);
  if (!isPhone) return null;
  const close = (open: boolean) => { if (!open) setList(null); };
  return <>
    <BottomSheet open={list === 'all'} onOpenChange={close} title={`Files in ${projectName}`}>
      <OtherFilesList isPhone projectName={projectName} files={files} rest={files.filter(file => !isOpen(file))} isOpen={isOpen}
        onPick={file => { setList(null); onPick(file); }} onSeeAll={() => { setList(null); onSeeAll(); }} />
    </BottomSheet>
    <BottomSheet open={list === 'new'} onOpenChange={close} title="New file">
      <BottomSheetLabel>Opens right away in {projectName}</BottomSheetLabel>
      {NEW_FILE_TYPES.map(type => {
        const { icon, color } = FILE_TYPE_LOOK[type];
        return <BottomSheetItem key={type} icon={icon} iconClassName={color} disabled={!onCreate} onClick={() => { setList(null); onCreate?.(type); }}>{FILE_KIND[type]}</BottomSheetItem>;
      })}
    </BottomSheet>
  </>;
}
