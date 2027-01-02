import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { forgetDatabases } from '@/hooks/useDataViewerHelpers';
import { isInstalledApp } from '@/lib/api';
import { accountOf, canConnect, connectsDifferently, draftOf, newDraft, withUrlRead, type ConnectionDraft } from '@/lib/connection-draft';
import { APP_PROBLEM, connectProblem, type ConnectionProblem } from '@/lib/connection-problems';
import { addedDatabases, byLastUse, usesOf, type Catalog, type Connection, type DatabaseUse } from '@/lib/connections';
import { addConnection, changeConnection, databasesOf, deleteConnection, loadConnections, tryConnection } from '@/lib/connections-api';
import { databaseOptions, fileNameOf, type DatabaseOption } from '@/lib/database-options';
import { makeDbClient, makeSqliteDbClient, type Made } from '@/lib/make-db-client';
import { named, notify } from '@/lib/notify';
import { missingForAccount } from '@/lib/sqlite-db-client';

export type DialogView = 'databases' | 'new' | 'edit' | 'delete';
export type DialogField = 'search' | 'host' | 'password' | 'tls' | 'file' | 'cancel';
type Lists = { connections: Connection[]; catalogs: Catalog[] };

interface DialogState {
  view: DialogView;
  /** The connection whose databases, settings or deletion is on the right. */
  selectedId: number | null;
  draft: ConnectionDraft;
  /** The settings of an edited connection as they are saved. */
  saved: ConnectionDraft | null;
  /** Null while the server is being asked. */
  databases: string[] | null;
  /** The problem is that this connection does not open, so there is no list. */
  isUnreachable: boolean;
  query: string;
  highlighted: number;
  picked: { name: string; isNew: boolean } | null;
  /** Null: the file has the name of its database. */
  typedName: string | null;
  problem: ConnectionProblem | null;
  busy: 'connecting' | 'creating' | 'deleting' | null;
}

const START: DialogState = {
  view: 'new', selectedId: null, draft: newDraft(), saved: null, databases: null, isUnreachable: false, query: '', highlighted: 0, picked: null, typedName: null, problem: null, busy: null,
};

export interface NewDbClientOptions {
  /** The chosen Project, or the one that a file without a choice goes to, which is made when there is none yet. */
  resolveProject: () => Promise<string | null>;
  /** `isOpen` is false when the dialog was closed while the tables were being read. */
  onCreated: (file: { uid: string; name: string }, isOpen: boolean) => void;
  /** These DB Clients were deleted together with their connection. */
  onDeleted: (files: DatabaseUse[]) => void;
}

/** The dialog New DB Client: saved connections on one side, and the databases or the settings of one of them on the other. */
export function useNewDbClient({ resolveProject, onCreated, onDeleted }: NewDbClientOptions) {
  const { user, isGuest } = useAuth();
  // The server has no DB Client anywhere else, so it is never asked there (BUG-226).
  const isOffered = isInstalledApp() && Boolean(user) && !isGuest;
  const [lists, setLists] = useState<Lists | null>(null);
  const [state, setState] = useState(START);
  const [focus, setFocus] = useState<{ field: DialogField } | null>(null);
  const isOpen = useRef(true);
  const attempt = useRef(0);

  const patch = (change: Partial<DialogState>) => setState(current => ({ ...current, ...change }));
  /** An answer counts only as long as nothing else was asked for and the dialog is open. */
  const begin = () => { const mine = ++attempt.current; return () => isOpen.current && mine === attempt.current; };
  const fail = (problem: ConnectionProblem) => {
    patch({ problem, busy: null });
    if (problem.field) setFocus({ field: problem.field });
  };

  const showDatabases = async (connection: Connection, catalogs: Catalog[], wanted = '') => {
    const isCurrent = begin();
    setState(current => ({
      ...START, view: 'databases', selectedId: connection.id, draft: newDraft(), typedName: current.typedName || null,
    }));
    setFocus({ field: 'search' });
    const found = await databasesOf(connection, catalogs);
    if (!isCurrent()) return;
    if (found.failure) return patch({ databases: [], isUnreachable: true, problem: connectProblem(found.failure, connection) });
    const only = connection.type === 'sqlite' ? found.value[0] : found.value.find(name => name === wanted);
    patch({ databases: found.value, picked: only ? { name: only, isNew: false } : null });
  };

  const showNew = () => {
    begin();
    setState(current => ({ ...START, draft: current.view === 'new' ? current.draft : newDraft(), typedName: current.typedName || null }));
    setFocus({ field: view === 'new' && draft.type === 'sqlite' ? 'file' : 'host' });
  };

  /** The connection that was used last, or the form when there is none. */
  const showFirst = ({ connections, catalogs }: Lists) => {
    const first = byLastUse(connections, catalogs)[0];
    if (first) void showDatabases(first, catalogs);
    else showNew();
  };

  const load = async () => {
    const isCurrent = begin();
    patch({ problem: null });
    const loaded = await loadConnections();
    if (!isCurrent()) return;
    if (!loaded) return patch({ problem: { ...APP_PROBLEM, title: 'Your connections could not be loaded' } });
    setLists(loaded);
    showFirst(loaded);
  };
  useEffect(() => {
    isOpen.current = true;
    if (isOffered) void load();
    return () => { isOpen.current = false; };
  }, [isOffered]);

  const connections = lists ? byLastUse(lists.connections, lists.catalogs) : [];
  const catalogs = lists?.catalogs ?? [];
  const selected = connections.find(connection => connection.id === state.selectedId) ?? null;
  const { view, draft, busy, problem } = state;

  const options = selected && state.databases ? databaseOptions({
    type: selected.type, databases: state.databases, added: addedDatabases(selected, catalogs), query: state.query,
    canCreate: selected.type !== 'sqlite' && !state.isUnreachable && selected.safeMode !== 'read-only', pickedNew: state.picked?.isNew ? state.picked.name : undefined,
  }) : [];
  const highlighted = Math.min(state.highlighted, Math.max(0, options.length - 1));
  // A search can hide the one that was picked. Nobody makes a DB Client from a database that is not on the screen.
  const picked = options.some(option => option.name === state.picked?.name) ? state.picked : null;
  const isNewFile = view === 'new' && draft.type === 'sqlite';
  const ownName = isNewFile ? fileNameOf('sqlite', draft.file) : selected && picked ? fileNameOf(selected.type, picked.name) : '';
  const fileName = state.typedName?.trim() || ownName;

  /** The dialog can be closed while the tables are read. The file is made all the same, and a message says so. */
  const create = async (name: string, make: (projectId: string) => Promise<Made>) => {
    attempt.current += 1;
    patch({ busy: 'creating', problem: null });
    const projectId = await resolveProject();
    const made: Made = projectId ? await make(projectId) : { problem: APP_PROBLEM };
    if ('uid' in made) return onCreated({ uid: made.uid, name }, isOpen.current);
    if (!isOpen.current) return void notify.error(named(name, 'was not created'), { description: made.problem.title });
    const { connection } = made;
    if (!connection) return fail(made.problem);
    // The connection is saved, so another try uses it and does not save the same file again.
    setLists(current => current && { ...current, connections: [...current.connections, connection] });
    setState({ ...START, view: 'databases', selectedId: connection.id, databases: [connection.host], picked: { name: connection.host, isNew: false }, typedName: name, problem: made.problem });
    setFocus({ field: 'search' });
  };

  const createFrom = (option: { name: string; isNew: boolean }) => {
    if (!selected || busy) return;
    const name = state.typedName?.trim() || fileNameOf(selected.type, option.name);
    void create(name, projectId => makeDbClient({
      connection: selected, catalogs, database: option.name, isNew: option.isNew, name, projectId,
      onDatabaseCreated: () => setState(current => ({ ...current, databases: [...(current.databases ?? []), option.name], picked: { name: option.name, isNew: false } })),
    }));
  };

  /** Tries what is typed before anything is saved. Null: it did not connect, or the answer came too late. */
  const tested = async (isCurrent: () => boolean, before?: ConnectionDraft) => {
    const typed = withUrlRead(draft);
    const account = accountOf(typed);
    patch({ draft: typed, busy: 'connecting', problem: null });
    const refused = before && !connectsDifferently(before, typed) ? null : await tryConnection(account, before && state.selectedId || undefined);
    if (!isCurrent()) return null;
    if (refused) fail(connectProblem(refused, account));
    return refused ? null : { account, database: typed.urlDatabase };
  };

  const connect = async () => {
    const isCurrent = begin();
    const ready = await tested(isCurrent);
    if (!ready) return;
    const added = await addConnection(ready.account);
    if (added.failure) return isCurrent() ? fail(APP_PROBLEM) : undefined;
    setLists(current => current && { ...current, connections: [...current.connections, added.value] });
    if (isCurrent()) void showDatabases(added.value, catalogs, ready.database);
  };

  const save = async () => {
    if (!selected || !state.saved) return;
    const isCurrent = begin();
    const ready = await tested(isCurrent, state.saved);
    if (!ready) return;
    const changed = await changeConnection(selected.id, ready.account);
    if (changed.failure) return isCurrent() ? fail(APP_PROBLEM) : undefined;
    forgetDatabases(changed.value.movedCatalogIds ?? []);
    const loaded = await loadConnections();
    setLists(current => loaded ?? (current && { ...current, connections: current.connections.map(connection => connection.id === selected.id ? changed.value : connection) }));
    if (isCurrent()) void showDatabases(changed.value, loaded?.catalogs ?? catalogs);
  };

  const remove = async () => {
    if (!selected || !lists) return;
    const isCurrent = begin();
    patch({ busy: 'deleting', problem: null });
    const uses = usesOf(selected, catalogs);
    const deleted = await deleteConnection(selected.id);
    if (deleted.failure) return isCurrent() ? fail({ ...APP_PROBLEM, title: `${selected.name} was not deleted` }) : undefined;
    notify.success(named(selected.name, 'deleted'));
    onDeleted(uses);
    const left = { ...lists, connections: lists.connections.filter(connection => connection.id !== selected.id) };
    setLists(left);
    if (isCurrent()) showFirst(left);
  };

  const canSubmit = !busy && {
    databases: Boolean(picked),
    new: isNewFile
      ? !missingForAccount({ type: 'sqlite', name: fileName, host: draft.file, erdName: fileName, projectId: 'chosen' }, false)
      : canConnect(draft),
    edit: canConnect(draft),
    delete: true,
  }[view];

  const submit = () => {
    if (!canSubmit || !lists) return;
    if (view === 'databases') createFrom(picked!);
    else if (view === 'delete') void remove();
    else if (view === 'edit') void save();
    else if (isNewFile) void create(fileName, projectId => makeSqliteDbClient(accountOf(draft), { name: fileName, projectId }));
    else void connect();
  };

  const pick = (option: DatabaseOption) => !busy && patch({
    picked: { name: option.name, isNew: option.isNew }, highlighted: options.findIndex(item => item.name === option.name), typedName: state.typedName || null,
  });

  /** Edit and Delete go back to the databases of the same connection. False: there is nothing to go back to. */
  const goBack = (): boolean => {
    if (view !== 'edit' && view !== 'delete') return false;
    if (selected && busy !== 'deleting') void showDatabases(selected, catalogs);
    return true;
  };

  return {
    isLoading: !lists && !problem,
    hasFailed: !lists && Boolean(problem),
    reload: () => void load(),
    connections, catalogs, selected, view, draft, picked, busy, problem, options, highlighted, focus, isNewFile,
    isListing: view === 'databases' && !state.databases,
    isUnreachable: state.isUnreachable,
    query: state.query,
    fileName: state.typedName ?? ownName,
    setFileName: (typedName: string) => patch({ typedName }),
    search: (query: string) => patch({ query, highlighted: 0 }),
    highlight: (index: number) => patch({ highlighted: index }),
    change: (next: ConnectionDraft) => { begin(); patch({ draft: next, problem: null, busy: null }); },
    pick, createFrom, submit, canSubmit, goBack, showNew,
    showDatabases: (connection: Connection) => void showDatabases(connection, catalogs),
    edit: (connection: Connection, field?: DialogField) => {
      begin();
      const saved = draftOf(connection, catalogs);
      setState(current => ({ ...START, view: 'edit', selectedId: connection.id, draft: saved, saved, typedName: current.typedName || null }));
      setFocus({ field: field ?? (connection.type === 'sqlite' ? 'file' : 'host') });
    },
    askToDelete: (connection: Connection) => {
      const isCurrent = begin();
      setState(current => ({ ...START, view: 'delete', selectedId: connection.id, typedName: current.typedName || null }));
      setFocus({ field: 'cancel' });
      // Another window can have made a DB Client from it since.
      void loadConnections().then(loaded => { if (loaded && isCurrent()) setLists(loaded); });
    },
    /** Whether something was typed in the form that closing the dialog would lose. */
    hasTyped: view === 'edit' ? draft !== state.saved : view === 'new' && (draft.password !== '' || draft.file !== '' || draft.name !== '' || draft.host !== START.draft.host),
  };
}
