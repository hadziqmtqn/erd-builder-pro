import React, { useState, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogBody,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
  AlertDialogMedia,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import {
  MoreHorizontal,
  Pencil,
  Trash2,
  Cable,
  Loader2,
  Database,
  Plus,
  ChevronDown,
  ChevronRight,
  HardDrive,
  Unplug,
} from 'lucide-react';
import type { DbAccount, DbCatalog, DatabaseEntry, DbType } from '@/hooks/useConnections';
import { dbClientDeletionWarning } from '@/lib/db-client-deletion';

const DB_TYPE_LABELS: Record<DbType, string> = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  sqlite: 'SQLite',
};

interface ConnectionCardProps {
  account: DbAccount;
  catalogs: DbCatalog[];
  onEdit: (account: DbAccount) => void;
  onDelete: (account: DbAccount) => void;
  onTest: (account: DbAccount) => void;
  onAddCatalog: (account: DbAccount) => void;
  onImportCatalog: (catalog: DbCatalog) => void;
  onDeleteCatalog: (catalog: DbCatalog) => void;
  isTesting?: boolean;
}

export function ConnectionCard({
  account,
  catalogs,
  onEdit,
  onDelete,
  onTest,
  onAddCatalog,
  onImportCatalog,
  onDeleteCatalog,
  isTesting,
}: ConnectionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [deletingCatalog, setDeletingCatalog] = useState<DbCatalog | null>(null);

  const { id, name, type, host, port } = account;

  const hostDisplay = type === 'sqlite'
    ? host || 'Local file'
    : host ? `${host}:${port || ''}` : '-';

  const toggleExpanded = (e: React.MouseEvent) => {
    e.stopPropagation();
    setExpanded(!expanded);
  };

  return (
    <>
      <div className="rounded-lg border transition-colors hover:bg-accent">
        {/* Account header */}
        <div className="flex items-start gap-3 p-4 cursor-pointer" onClick={toggleExpanded}>
          {/* DB type indicator */}
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border bg-muted/50">
            <HardDrive className="h-4 w-4 text-muted-foreground" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="truncate pr-2 text-sm font-medium" title={name}>{name}</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="text-xs px-1.5 py-0 h-4 text-muted-foreground">
                  {DB_TYPE_LABELS[type]}
                </Badge>
                <Badge variant="outline" className={account.environment === 'production' ? 'h-5 border-destructive/30 bg-destructive/10 px-1.5 py-0 text-xs uppercase text-destructive' : 'h-5 px-1.5 py-0 text-xs uppercase'}>{account.environment || 'development'}</Badge>
                {account.safeMode === 'read-only' && <Badge variant="outline" className="h-5 border-success/30 bg-success/10 px-1.5 py-0 text-xs text-success">READ ONLY</Badge>}
                {account.sslMode && account.sslMode !== 'disable' && <Badge variant="outline" className="h-5 px-1.5 py-0 text-xs">TLS</Badge>}
                {catalogs.length > 0 && (
                  <Badge variant="outline" className="text-xs px-1.5 py-0 h-4 bg-muted">
                    {type === 'sqlite' ? '1 DB' : `${catalogs.length} DB`}
                  </Badge>
                )}
              </div>
            </div>
            <div className="mt-2 truncate text-xs text-muted-foreground" title={hostDisplay}>
              {hostDisplay}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              aria-label={expanded ? 'Hide databases' : 'Show databases'}
              variant="ghost"
              size="icon-sm"
              className="h-7 w-7"
              onClick={toggleExpanded}
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button aria-label="Connection actions" variant="ghost" size="icon-sm" className="h-7 w-7" />
                }
                onClick={e => e.stopPropagation()}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-36">
                <DropdownMenuItem onClick={(e: any) => { e.stopPropagation(); onTest(account); }} disabled={isTesting} className="cursor-pointer">
                  {isTesting ? (
                    <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" />
                  ) : (
                    <Cable className="h-3.5 w-3.5 mr-2" />
                  )}
                  Test
                </DropdownMenuItem>
                <DropdownMenuItem onClick={(e: any) => { e.stopPropagation(); onEdit(account); }} className="cursor-pointer">
                  <Pencil className="h-3.5 w-3.5 mr-2" />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={(e: any) => { e.stopPropagation(); onDelete(account); }} className="cursor-pointer text-destructive focus:text-destructive">
                  <Trash2 className="h-3.5 w-3.5 mr-2" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Expanded: catalogs */}
        {expanded && (
          <div className="border-t px-3 py-2 space-y-1.5">
            {catalogs.length === 0 ? (
              <p className="text-xs text-muted-foreground py-1">No databases connected yet</p>
            ) : (
              <ScrollArea className="max-h-48">
                {catalogs.map(cat => (
                  <div
                    key={cat.id}
                    className="flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-accent group/cat"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Database className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <span className="text-xs truncate">{cat.label || cat.databaseName}</span>
                      {cat.label && cat.label !== cat.databaseName && (
                        <span className="text-xs text-muted-foreground">({cat.databaseName})</span>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover/cat:opacity-100 transition-opacity">
                      <Button
                        aria-label="Import as ERD"
                        variant="ghost"
                        size="icon-sm"
                        className="size-7"
                        title="Import as ERD"
                        onClick={(e) => { e.stopPropagation(); onImportCatalog(cat); }}
                      >
                        <Database className="h-3 w-3" />
                      </Button>
                      <Button
                        aria-label="Disconnect database"
                        variant="ghost"
                        size="icon-sm"
                        className="size-7 text-destructive"
                        title="Disconnect database"
                        onClick={(e) => { e.stopPropagation(); setDeletingCatalog(cat); }}
                      >
                        <Unplug className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </ScrollArea>
            )}

            {type !== 'sqlite' && (
              <Button
                variant="ghost"
                size="sm"
                className="w-full h-7 text-xs justify-start text-muted-foreground hover:text-foreground"
                onClick={(e) => { e.stopPropagation(); onAddCatalog(account); }}
              >
                <Plus className="h-3 w-3 mr-1.5" />
                Add Database
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Delete catalog confirmation */}
      <AlertDialog open={deletingCatalog !== null} onOpenChange={open => !open && setDeletingCatalog(null)}>
        <AlertDialogContent size="sm" className="max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10">
              <Unplug className="w-5 h-5 text-destructive" />
            </AlertDialogMedia>
            <AlertDialogTitle>Disconnect Database</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogBody>
            <AlertDialogDescription>
              Disconnect <strong>{deletingCatalog?.label || deletingCatalog?.databaseName}</strong>?
              {dbClientDeletionWarning(deletingCatalog?._count?.dbClients ?? null)}{' '}
              Nothing in the database itself is changed.
            </AlertDialogDescription>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deletingCatalog) onDeleteCatalog(deletingCatalog);
                setDeletingCatalog(null);
              }}
            >
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
