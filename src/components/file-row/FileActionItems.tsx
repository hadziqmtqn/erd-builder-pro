import { Fragment, type ReactNode } from 'react';
import { ContextMenuGroup, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator } from '@/components/ui/context-menu';
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut } from '@/components/ui/dropdown-menu';
import type { FileAction } from '@/hooks/useFileActions';

const PARTS = {
  dropdown: { Group: DropdownMenuGroup, Label: DropdownMenuLabel, Item: DropdownMenuItem, Separator: DropdownMenuSeparator },
  context: { Group: ContextMenuGroup, Label: ContextMenuLabel, Item: ContextMenuItem, Separator: ContextMenuSeparator },
};

interface FileActionItemsProps {
  /** Opened by a button, or by a right click. */
  menu: keyof typeof PARTS;
  name: string;
  actions: readonly FileAction[];
  /** Another look for one action; null for the usual one. */
  renderAction?: (action: FileAction) => ReactNode;
}

/** The name of a file and what can be done with it, the same in every menu. */
export function FileActionItems({ menu, name, actions, renderAction }: FileActionItemsProps) {
  const { Group, Label, Item, Separator } = PARTS[menu];
  return (
    <Group>
      <Label className="truncate">{name}</Label>
      {actions.map((action, index) => (
        <Fragment key={action.key}>
          {action.startsGroup && index > 0 && <Separator />}
          {renderAction?.(action) ?? <Item variant={action.isDestructive ? 'destructive' : 'default'} disabled={action.disabled} onClick={action.onSelect}>
            <action.icon /><span>{action.label}</span>
            {action.shortcut && <DropdownMenuShortcut>{action.shortcut}</DropdownMenuShortcut>}
          </Item>}
        </Fragment>
      ))}
    </Group>
  );
}
