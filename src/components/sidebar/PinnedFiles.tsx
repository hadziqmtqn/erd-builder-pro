import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FileActionItems } from '@/components/file-row/FileActionItems';
import { ListedFileContextMenu } from '@/components/file-row/ListedFileMenu';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { EditFileDialog } from '@/components/modals/EditFileDialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { useListedFileActions } from '@/hooks/useListedFileActions';
import { FILE_ROUTES, fileKey, filePath, type ListedFile } from '@/lib/listed-file';
import type { FileTypeKey } from '@/lib/file-types';
import { usePinnedFiles } from '@/lib/pinned-files';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { SidebarRowAction } from './SidebarRowAction';

const SHOWN = 5;

/** The open file, by the names a pin can have for it: the one in the address, and the one of the file in use in split view. */
function useOpenFileKeys(): string[] {
  const { pathname } = useLocation();
  const { activeDocument, view } = useWorkspace();
  const [, route, id] = pathname.match(/^(\/[^/]+)\/([^/]+)$/) ?? [];
  const type = (Object.keys(FILE_ROUTES) as FileTypeKey[]).find(key => FILE_ROUTES[key] === route);
  if (!type) return [];
  const uid = activeDocument?.uid ?? activeDocument?.id;
  return type !== 'db-client' && uid != null ? [`${view}:${uid}`] : [`${type}:${decodeURIComponent(id)}`];
}

/** The files the user pinned, from any Project of this workspace. Nobody else sees them (ERD-014.5). */
export function PinnedFiles() {
  const pins = usePinnedFiles();
  const navigate = useNavigate();
  const openKeys = useOpenFileKeys();
  const [isExpanded, setIsExpanded] = useState(false);
  const [editing, setEditing] = useState<ListedFile | null>(null);
  const actionsOf = useListedFileActions(setEditing);
  const { projects } = useWorkspace();
  const more = (pins?.length ?? 0) - SHOWN;
  const shown = isExpanded ? pins : pins?.slice(0, SHOWN);

  return <>
    {shown && shown.length > 0 && <SidebarGroup>
      <SidebarGroupLabel id="pinned-files" className="pointer-coarse:h-11">Pinned</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu aria-labelledby="pinned-files">
          {shown.map(pin => {
            const file = { ...pin, projectName: projects.find((project: any) => String(project.id) === pin.projectId)?.name ?? pin.projectName };
            const actions = actionsOf(file);
            return (
              <ListedFileContextMenu key={fileKey(file)} name={file.title} actions={actions} render={<SidebarMenuItem />}>
                <SidebarMenuButton className="tap-beside-action pr-10" title={[file.title, file.projectName].filter(Boolean).join(', ')} isActive={openKeys.includes(fileKey(file))} onClick={() => navigate(filePath(file))}>
                  <FileTypeIcon type={file.type} className="size-4.5" />
                  <span className="min-w-0 flex-1 truncate">{file.title}</span>
                </SidebarMenuButton>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<SidebarRowAction onTouch aria-label={`File actions: ${file.title}`} />} />
                  <DropdownMenuContent align="end" className="w-52"><FileActionItems menu="dropdown" name={file.title} actions={actions} /></DropdownMenuContent>
                </DropdownMenu>
              </ListedFileContextMenu>
            );
          })}
          {more > 0 && <SidebarMenuItem>
            <SidebarMenuButton aria-expanded={isExpanded} className="text-muted-foreground" onClick={() => setIsExpanded(!isExpanded)}>
              {isExpanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
              <span>{isExpanded ? 'Show less' : `Show ${more} more`}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>}
    <EditFileDialog file={editing} onClose={() => setEditing(null)} />
  </>;
}
