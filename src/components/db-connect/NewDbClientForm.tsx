import { useEffect, useRef, type RefObject } from 'react';
import { Loader2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useFileProject, type FileProjectOptions } from '@/hooks/useFileProject';
import { useNewDbClient, type NewDbClientOptions } from '@/hooks/useNewDbClient';
import type { ConnectionProblem } from '@/lib/connection-problems';
import { usesOf } from '@/lib/connections';
import { ConnectionList } from './ConnectionList';
import { DatabaseType, ServerFields, SqliteFields } from './ConnectionFields';
import { DatabasePicker } from './DatabasePicker';
import { DeleteConnection } from './DeleteConnection';
import { FileFields } from './FileFields';
import { FirstSteps } from './FirstSteps';

function ProblemAlert({ problem, action }: { problem: ConnectionProblem; action?: { label: string; onClick: () => void } }) {
  return (
    <Alert variant="destructive" className="mx-4 mt-2 mb-4 w-auto shrink-0">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="font-medium wrap-anywhere">{problem.title}</p>
        <p className="text-muted-foreground">{problem.help}</p>
        {problem.detail && <p title={problem.detail} className="truncate font-mono text-xs text-muted-foreground">{problem.detail}</p>}
      </div>
      {action && <Button variant="outline" size="sm" onClick={action.onClick}>{action.label}</Button>}
    </Alert>
  );
}

interface NewDbClientFormProps extends FileProjectOptions, Omit<NewDbClientOptions, 'resolveProject'> {
  /** Whether the dialog stays open when it is closed in this way. */
  stays: RefObject<(reason: string) => boolean>;
  onClose: () => void;
}

/** Saved connections on the left; the databases or the settings of one of them, and the file to make, on the right. */
export function NewDbClientForm({ stays, onClose, onCreated, onDeleted, ...projects }: NewDbClientFormProps) {
  const project = useFileProject(projects);
  const dialog = useNewDbClient({ resolveProject: project.resolve, onCreated, onDeleted });
  const { view, draft, selected, busy, problem, focus, picked } = dialog;
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    // `ConnectionOptions` has to open before its TLS field can take the focus.
    if (!focus || focus.field === 'tls') return;
    // On a touch screen the keyboard would cover the list.
    if (focus.field === 'search' && window.matchMedia('(pointer: coarse)').matches) return;
    const field = form.current?.querySelector<HTMLElement>(`[data-field="${focus.field}"]`);
    field?.focus({ preventScroll: true });
    if (field instanceof HTMLInputElement) field.select();
  }, [focus]);

  // Escape leaves the settings of a connection first. A click beside the dialog does not throw away what was typed.
  useEffect(() => { stays.current = reason => reason === 'escape-key' ? dialog.goBack() : reason === 'outside-press' && dialog.hasTyped; });

  const isBlocked = busy === 'creating' || busy === 'deleting';
  const isFirstUse = !dialog.isLoading && !dialog.hasFailed && dialog.connections.length === 0;
  const isForm = view === 'new' || view === 'edit';
  const deletedFiles = selected ? usesOf(selected, dialog.catalogs).length : 0;
  const main = {
    databases: 'Create DB Client',
    new: dialog.isNewFile ? 'Create DB Client' : 'Connect',
    edit: 'Save',
    delete: deletedFiles ? `Delete connection and ${deletedFiles} ${deletedFiles === 1 ? 'file' : 'files'}` : 'Delete connection',
  }[view];
  const note = view === 'databases' && picked?.isNew ? `Creates the database ${picked.name} first.`
    : view === 'new' && !dialog.isNewFile ? 'Saved once it connects, password encrypted.' : '';

  const repair = selected && view === 'databases' && dialog.isUnreachable
    ? problem?.field && problem.field !== 'host'
      ? { label: 'Edit', onClick: () => dialog.edit(selected, problem.field) }
      : { label: 'Try again', onClick: () => dialog.showDatabases(selected) }
    : undefined;

  return (
    <form ref={form} noValidate aria-busy={busy !== null} className="flex min-h-0 flex-1 flex-col" onSubmit={event => { event.preventDefault(); event.stopPropagation(); dialog.submit(); }}>
      <DialogHeader className="gap-1 bg-transparent p-4 pt-5 pr-14 pl-6">
        <DialogTitle className="text-[19px] font-semibold tracking-tight">New DB Client</DialogTitle>
        <DialogDescription>{isFirstUse ? 'Connect to a database server, then choose a database.' : 'Choose a database, or connect to another server.'}</DialogDescription>
      </DialogHeader>
      {dialog.hasFailed ? <div className="flex-1 pt-2"><ProblemAlert problem={problem!} action={{ label: 'Try again', onClick: dialog.reload }} /></div> : (
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <div className="flex w-60 shrink-0 flex-col border-r bg-muted/30 max-md:max-h-2/5 max-md:w-full max-md:border-r-0 max-md:border-b">
            {dialog.isLoading && <div aria-hidden="true" className="grid gap-0.5 p-2 pt-9"><Skeleton className="h-13 rounded-lg" /><Skeleton className="h-13 rounded-lg" /></div>}
            {isFirstUse && <FirstSteps projectName={project.items.find(item => item.value === project.value)?.label ?? 'your Project'} />}
            {dialog.connections.length > 0 && (
              <ConnectionList
                connections={dialog.connections} catalogs={dialog.catalogs} selectedId={view === 'new' ? null : selected?.id ?? null} disabled={isBlocked}
                onSelect={dialog.showDatabases} onEdit={connection => dialog.edit(connection)} onDelete={dialog.askToDelete} onNew={dialog.showNew}
              />
            )}
          </div>
          {!dialog.isLoading && (
            <fieldset disabled={isBlocked} className="flex min-h-0 min-w-0 flex-1 flex-col">
              {view === 'databases' && selected && (
                <DatabasePicker
                  connectionName={selected.name} isUnreachable={dialog.isUnreachable} isListing={dialog.isListing} canCreate={selected.type !== 'sqlite' && selected.safeMode !== 'read-only'}
                  query={dialog.query} options={dialog.options} highlighted={dialog.highlighted} pickedName={picked?.name}
                  onSearch={dialog.search} onHighlight={dialog.highlight} onPick={dialog.pick} onCreate={dialog.createFrom}
                />
              )}
              {isForm && (
                <div className="grid min-h-0 flex-1 content-start gap-4 overflow-auto p-4">
                  {view === 'edit' ? <p className="truncate font-medium">Edit {selected?.name}</p> : <DatabaseType draft={draft} onChange={dialog.change} />}
                  {draft.type === 'sqlite'
                    ? <SqliteFields draft={draft} onChange={dialog.change} problemField={problem?.field} isEdited={view === 'edit'} />
                    : <ServerFields key={selected?.id ?? 'new'} draft={draft} onChange={dialog.change} problemField={problem?.field} savedPassword={view === 'edit' && Boolean(selected?.password)} focus={focus} />}
                </div>
              )}
              {view === 'delete' && selected && <DeleteConnection connection={selected} catalogs={dialog.catalogs} />}
              {problem && <ProblemAlert problem={problem} action={repair} />}
              {(view === 'databases' || dialog.isNewFile) && <FileFields name={dialog.fileName} onNameChange={dialog.setFileName} project={project} />}
            </fieldset>
          )}
        </div>
      )}
      <DialogFooter className="items-center border-t-0 bg-transparent px-6 pt-3.5 pb-5 max-md:flex-col max-md:items-stretch max-md:border-t max-md:px-4 max-md:pb-4">
        {note && <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground max-md:flex-none" title={note}>{note}</p>}
        <div className="ml-auto flex min-w-0 gap-2 max-md:ml-0 max-md:*:flex-auto">
          <Button data-field="cancel" variant="secondary" className="h-9.5 rounded-full px-4.25" disabled={busy === 'deleting'} onClick={() => { if (!dialog.goBack()) onClose(); }}>Cancel</Button>
          <Button type="submit" variant={view === 'delete' ? 'destructive' : 'default'} className="h-9.5 min-w-0 rounded-full px-4.25" disabled={!dialog.canSubmit || dialog.isLoading || dialog.hasFailed}>
            {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
            {busy === 'creating' ? 'Reading tables' : busy === 'connecting' ? 'Connecting' : busy === 'deleting' ? 'Deleting' : main}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
