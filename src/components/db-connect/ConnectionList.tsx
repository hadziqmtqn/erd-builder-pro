import { MoreHorizontal, Pencil, Plus, Server, Trash2 } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { addressOf, DB_TYPES, ENVIRONMENTS, type Catalog, type Connection } from '@/lib/connections';
import { cn } from '@/lib/utils';

const ROW = 'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/55 disabled:pointer-events-none disabled:opacity-50 aria-[current]:bg-sidebar-accent aria-[current]:font-medium [&>svg]:size-4.5 [&>svg]:shrink-0';

interface ConnectionListProps {
  connections: Connection[];
  catalogs: Catalog[];
  /** Null while a new connection is being made. */
  selectedId: number | null;
  disabled: boolean;
  onSelect: (connection: Connection) => void;
  onEdit: (connection: Connection) => void;
  onDelete: (connection: Connection) => void;
  onNew: () => void;
}

/** The saved connections, the one that was used last first. */
export function ConnectionList({ connections, catalogs, selectedId, disabled, onSelect, onEdit, onDelete, onNew }: ConnectionListProps) {
  return (
    <>
      <div className="min-h-0 flex-1 overflow-auto p-2">
        <h3 id="connections-label" className="flex h-7 items-center px-2.5 text-xs font-semibold text-muted-foreground">Connections</h3>
        <ul aria-labelledby="connections-label" className="grid gap-0.5">
          {connections.map(connection => {
            const address = addressOf(connection, catalogs);
            const type = DB_TYPES[connection.type].name;
            const isProduction = connection.environment === 'production';
            return (
              <li key={connection.id} className="group/connection relative">
                <button
                  type="button" disabled={disabled} onClick={() => onSelect(connection)} aria-current={connection.id === selectedId || undefined}
                  title={`${connection.name}. ${type}, ${address}, ${ENVIRONMENTS[connection.environment]}`}
                  className={cn(ROW, 'h-13 pr-8 tap-beside-action pointer-coarse:pr-11')}
                >
                  <Server aria-hidden="true" />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate font-medium">{connection.name}</span>
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {isProduction && <span className="text-warning">Production, </span>}{isProduction && connection.type !== 'sqlite' ? address : `${type}, ${address}`}
                    </span>
                  </span>
                </button>
                {/* Beside the row and not inside it: a button in a button is invalid HTML. */}
                <DropdownMenu>
                  <DropdownMenuTrigger render={
                    <button
                      type="button" disabled={disabled} aria-label={`Connection actions: ${connection.name}`} title="Edit or delete"
                      className="absolute top-3 right-1 z-1 flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-0 outline-none group-hover/connection:opacity-100 hover:bg-sidebar-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-sidebar-accent aria-expanded:text-foreground aria-expanded:opacity-100 pointer-coarse:top-1 pointer-coarse:right-0 pointer-coarse:size-11 pointer-coarse:opacity-100"
                    >
                      <MoreHorizontal aria-hidden="true" className="size-4" />
                    </button>
                  } />
                  {/* Both items move the focus to what they open. */}
                  <DropdownMenuContent align="start" className="min-w-44" finalFocus={false}>
                    <DropdownMenuItem onClick={() => onEdit(connection)}><Pencil aria-hidden="true" />Edit</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => onDelete(connection)}><Trash2 aria-hidden="true" />Delete</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="border-t p-2">
        <button type="button" disabled={disabled} onClick={onNew} aria-current={selectedId === null || undefined} className={cn(ROW, 'h-8.5 pointer-coarse:h-11')}>
          <Plus aria-hidden="true" />New connection
        </button>
      </div>
    </>
  );
}
