import { useState } from 'react';
import { Capsule } from '@/components/ui/capsule';
import { Tabs, TabsList } from '@/components/ui/tabs';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useElementWidth } from '@/hooks/useElementWidth';
import { useIsTouch } from '@/hooks/useIsTouch';
import type { FileAction } from '@/hooks/useFileActions';
import { arrangeTabs } from '@/lib/file-tabs';
import { useRecentFiles } from '@/lib/recent-files';
import { FileTab } from './FileTab';
import { NewFileMenu } from './NewFileMenu';
import { OtherFiles } from './OtherFiles';
import type { NewFileType, ProjectTab } from './types';

export interface FileTabBarProps {
  files: readonly ProjectTab[];
  /** The keys of the open files: one, or two in split view. */
  open: readonly string[];
  /** The key of the file in use. */
  active: string;
  projectName: string;
  splitBlocked: string | null;
  isCreating: boolean;
  onSelect: (file: ProjectTab) => void;
  onSplit: (file: ProjectTab) => void;
  onRename?: (name: string) => void;
  onCopyPath: (file: ProjectTab) => void;
  /** Pin or unpin; null where files cannot be pinned. */
  pinOf: (file: ProjectTab) => FileAction | null;
  onCreate?: (type: NewFileType) => void;
  onSeeAll: () => void;
}

/** The sizes of `Capsule`, which the tabs have to leave room for. */
const SIZES = { mouse: { button: 34, frame: 10 }, touch: { button: 44, frame: 6 } };
const BUTTON_GAP = 2;
const CAPSULE_GAP = 8;

/** The open files and the ones used last, as tabs of an equal width; the others in one list beside them. */
export function FileTabBar({ files, open, active, projectName, splitBlocked, isCreating, onSelect, onSplit, onRename, onCopyPath, pinOf, onCreate, onSeeAll }: FileTabBarProps) {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const available = useElementWidth(box);
  const isTouch = useIsTouch();
  const recent = useRecentFiles();
  const size = isTouch ? SIZES.touch : SIZES.mouse;
  const roomBeside = (buttons: number) => available - size.frame - (buttons ? CAPSULE_GAP + size.frame + buttons * size.button + (buttons - 1) * BUTTON_GAP : 0);
  const arrange = (buttons: number) => arrangeTabs(files, { open, recent, room: roomBeside(buttons), isTouch });
  const buttons = onCreate ? 1 : 0;
  const all = arrange(buttons);
  const { shown, rest, width } = all.rest.length ? arrange(buttons + 1) : all;

  return (
    <nav ref={setBox} aria-label="Project files" className="flex min-w-0 flex-1 items-center gap-2">
      {available > 0 && <>
        <TooltipProvider delay={400}>
          <Capsule className="shrink">
            <Tabs value={active} onValueChange={key => { const file = files.find(candidate => candidate.key === key); if (file) onSelect(file); }} className="min-w-0">
              <TabsList variant="line" aria-label={`Files in ${projectName}`} className="min-w-0 justify-start">
                {shown.map(file => (
                  <FileTab key={file.key} file={file} width={width} isOpen={open.includes(file.key)} splitBlocked={file.pane ? splitBlocked : undefined}
                    onSplit={() => onSplit(file)} onRename={file.key === active ? onRename : undefined} onCopyPath={() => onCopyPath(file)} pin={pinOf(file)} />
                ))}
              </TabsList>
            </Tabs>
          </Capsule>
        </TooltipProvider>
        {(rest.length > 0 || onCreate) && <Capsule>
          {rest.length > 0 && <OtherFiles projectName={projectName} files={files} rest={rest} isOpen={file => open.includes(file.key)} split={{ blocked: splitBlocked, onSplit }} onPick={onSelect} onSeeAll={onSeeAll} />}
          {onCreate && <NewFileMenu projectName={projectName} isCreating={isCreating} onCreate={onCreate} />}
        </Capsule>}
      </>}
    </nav>
  );
}
