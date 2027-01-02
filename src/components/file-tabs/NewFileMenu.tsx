import type { ReactElement } from 'react';
import { Loader2, Lock, Plus } from 'lucide-react';
import { CapsuleButton } from '@/components/ui/capsule';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { FILE_TYPE_LOOK } from '@/lib/file-type-look';
import type { FileTypeKey } from '@/lib/file-types';
import { FILE_KIND, NEW_FILE_TYPES, type NewFileType } from './types';

interface NewFileMenuProps {
  projectName: string;
  isCreating: boolean;
  /** False without a network. A DB Client can still be made then, because its database can be on this computer. */
  canCreate?: boolean;
  onCreate: (type: NewFileType) => void;
  /** Only in an installed app. */
  onNewDbClient?: () => void;
  /** Types that the plan of the Team does not include. */
  locked?: readonly FileTypeKey[];
  /** The button that opens it; the round one of the tab bar by default. */
  trigger?: ReactElement;
}

const DbClientIcon = FILE_TYPE_LOOK['db-client'].icon;

export function NewFileMenu({ projectName, isCreating, canCreate = true, onCreate, onNewDbClient, locked = [], trigger }: NewFileMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={isCreating} render={trigger ?? <CapsuleButton size="bar-icon" aria-label="New file" title="New file">{isCreating ? <Loader2 className="animate-spin" /> : <Plus />}</CapsuleButton>} />
      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">Opens right away in {projectName}</DropdownMenuLabel>
          {NEW_FILE_TYPES.map(type => {
            const { icon: Icon, color } = FILE_TYPE_LOOK[type];
            const isLocked = locked.includes(type);
            return <DropdownMenuItem key={type} disabled={isLocked || !canCreate} onClick={() => onCreate(type)}><Icon className={color} />{FILE_KIND[type]}{isLocked && <Lock aria-label="Not in your plan" className="ml-auto size-3.5" />}</DropdownMenuItem>;
          })}
        </DropdownMenuGroup>
        {onNewDbClient && <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onNewDbClient}><DbClientIcon className={FILE_TYPE_LOOK['db-client'].color} />{FILE_KIND['db-client']}</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
