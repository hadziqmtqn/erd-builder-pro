import { Loader2, Plus } from 'lucide-react';
import { CapsuleButton } from '@/components/ui/capsule';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { FILE_TYPE_LOOK } from '@/lib/file-type-look';
import { FILE_KIND, NEW_FILE_TYPES, type NewFileType } from './types';

export function NewFileMenu({ projectName, isCreating, onCreate }: { projectName: string; isCreating: boolean; onCreate: (type: NewFileType) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={isCreating} render={<CapsuleButton size="bar-icon" aria-label="New file" title="New file" />}>
        {isCreating ? <Loader2 className="animate-spin" /> : <Plus />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">Opens right away in {projectName}</DropdownMenuLabel>
          {NEW_FILE_TYPES.map(type => {
            const { icon: Icon, color } = FILE_TYPE_LOOK[type];
            return <DropdownMenuItem key={type} onClick={() => onCreate(type)}><Icon className={color} />{FILE_KIND[type]}</DropdownMenuItem>;
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
