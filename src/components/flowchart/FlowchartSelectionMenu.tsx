import { Trash2 } from 'lucide-react';
import { ContextMenu, ContextMenuContent, ContextMenuItem } from '@/components/ui/context-menu';

export interface SelectionMenu { x: number; y: number; ids: string[] }

/** The menu of several symbols that were marked together. */
export function FlowchartSelectionMenu({ menu, onDelete, onClose }: { menu: SelectionMenu | null; onDelete: (ids: string[]) => void; onClose: () => void }) {
  return (
    <ContextMenu open={menu !== null} onOpenChange={open => { if (!open) onClose(); }}>
      {menu && (
        <ContextMenuContent
          className="min-w-36"
          positionerClassName="z-[210]"
          anchor={{ getBoundingClientRect: () => DOMRect.fromRect({ x: menu.x, y: menu.y, width: 0, height: 0 }) }}
        >
          <ContextMenuItem variant="destructive" onClick={() => { onDelete(menu.ids); onClose(); }}>
            <Trash2 aria-hidden="true" />
            Delete {menu.ids.length} {menu.ids.length === 1 ? 'symbol' : 'symbols'}
          </ContextMenuItem>
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}
