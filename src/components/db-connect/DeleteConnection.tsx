import { FileTypeIcon } from '@/components/FileTypeIcon';
import { countDbClients, dbClientDeletionWarning } from '@/lib/db-client-deletion';
import { usesOf, type Catalog, type Connection } from '@/lib/connections';

/** What goes together with a connection, before it goes (BUG-223). */
export function DeleteConnection({ connection, catalogs }: { connection: Connection; catalogs: Catalog[] }) {
  const uses = usesOf(connection, catalogs);
  return (
    <div role="alert" className="grid min-h-0 flex-1 content-start gap-3 overflow-auto p-6">
      <p className="text-base font-medium wrap-anywhere">Delete {connection.name}?</p>
      <p className="text-muted-foreground">{dbClientDeletionWarning(countDbClients(connection, catalogs))}</p>
      {uses.length > 0 && (
        <ul className="grid gap-1 rounded-lg border p-2">
          {uses.map(({ uid, name, isDeleted, project }) => (
            <li key={uid} className="flex h-8 items-center gap-2 px-1.5">
              <FileTypeIcon type="db-client" />
              <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
              <span className="max-w-1/2 truncate text-xs text-muted-foreground">{isDeleted ? 'In the Trash' : project?.name}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground">{connection.type === 'sqlite' ? 'The SQLite file itself is not changed.' : 'The databases on the server are not changed.'}</p>
    </div>
  );
}
