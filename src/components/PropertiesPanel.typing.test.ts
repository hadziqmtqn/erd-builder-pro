import { act, Children, createElement as h, isValidElement, useCallback, useState, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const told = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: told, info() {}, success() {} } }));
const flow = vi.hoisted(() => ({ nodes: [] as unknown[] }));
vi.mock('@xyflow/react', async original => ({ ...await original<typeof import('@xyflow/react')>(), useReactFlow: () => ({ getNodes: () => flow.nodes }) }));

import { createRoot, type Root } from 'react-dom/client';
import { useWaitingTableEdit } from '@/hooks/useWaitingTableEdit';
import type { Column, Entity } from '@/types';
import PropertiesPanel from './PropertiesPanel';

const column = (id: string, more: Partial<Column> = {}): Column => ({ id, name: id, type: 'VARCHAR', max_length: 255, is_pk: false, is_nullable: true, default_value: 'NULL', ...more });
const users: Entity = {
  id: 'users', name: 'users', x: 0, y: 0, color: '#000', constraints: [], indexes: [],
  columns: [column('email'), column('price', { type: 'DECIMAL', max_length: null }), column('status', { type: 'ENUM', max_length: null, enum_values: 'a' })],
};
/** The same table as an import can leave it: nullable columns without a default value, length or comment. */
const imported: Entity = { ...users, columns: users.columns.map(({ default_value: _default, max_length: _length, ...rest }) => rest) };
const posts: Entity = { ...users, id: 'posts', name: 'posts', columns: [column('title')] };

function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}

const page = {} as {
  drawn: ReactElement<any>[]; table: Entity; change: (table: Entity) => void;
  show: (shown: { file?: string; editing?: boolean }) => void; leaveFile: () => Promise<void>;
};
/** Every edit that reached the canvas; each one is a step for Undo. */
let sent: { table: Entity; file: string; immediate?: boolean }[] = [];

/** The real table editor in real React. Its elements are read, not drawn, because there is no DOM here. */
function Editor(props: Parameters<typeof PropertiesPanel>[0]) {
  page.drawn = elements(PropertiesPanel(props));
  return null;
}
/** One ERD file with its open table editor, and what the app does when it is left. */
function App({ isShared, start }: { isShared: boolean; start: Entity }) {
  const [table, setTable] = useState(start);
  const [{ file, editing }, show] = useState({ file: 'shop', editing: true });
  const handleEntityUpdate = useCallback(async (edited: Entity, options?: { immediate?: boolean }) => {
    sent.push({ table: edited, file, ...options });
    setTable(edited);
  }, [file]);
  const nothing = async () => {};
  const { waitingTableEditRef, updateTable, flushPendingSaves } = useWaitingTableEdit({ activeDiagramId: file, view: 'erd', handleEntityUpdate, flushAutoSave: nothing, syncDrafts: nothing });
  Object.assign(page, { table, change: setTable, leaveFile: flushPendingSaves, show: (next: object) => show(shown => ({ ...shown, ...next })) });
  flow.nodes = [table, posts].map(data => ({ id: data.id, data }));
  return editing && file === 'shop'
    ? h(Editor, { selectedEntity: table, onUpdateEntity: updateTable, waitingEditRef: isShared ? waitingTableEditRef : undefined, onDeleteEntity: () => {} })
    : null;
}

let root: Root;
const step = (run: () => unknown) => act(async () => { await run(); });
async function openEditor({ isShared = true, start = users } = {}) {
  const noElement = { nodeType: 1, tagName: 'DIV', addEventListener() {}, removeEventListener() {}, ownerDocument: document };
  root = createRoot(noElement as unknown as HTMLElement);
  await step(() => root.render(h(App, { isShared, start })));
}
const find = (matches: (props: any) => boolean, column?: string) => {
  const drawn = column ? elements(page.drawn.find(element => element.props['data-column-id'] === column)) : page.drawn;
  return drawn.find(element => matches(element.props))!.props;
};
const placeholder = (column: string, text: string) => () => find(props => props.placeholder?.startsWith(text), column);
const FIELDS: Record<string, { props: () => any; text: string; saved?: string; read: (table: Entity) => unknown }> = {
  'the table name': { props: () => find(props => props['data-table-name-input']), text: 'people', read: table => table.name },
  'a column name': { props: placeholder('email', 'Column name'), text: 'mail ', saved: 'mail', read: table => table.columns[0].name },
  'a length': { props: placeholder('email', 'Max'), text: '77', read: table => String(table.columns[0].max_length) },
  'a precision': { props: placeholder('price', 'Prec'), text: '15', read: table => String(table.columns[1].numeric_precision) },
  'a scale': { props: placeholder('price', 'Scale'), text: '4', read: table => String(table.columns[1].numeric_scale) },
  'ENUM values': { props: placeholder('status', 'Enum values'), text: 'a, b', read: table => table.columns[2].enum_values },
  'a default value': { props: placeholder('email', 'NULL, 0'), text: "'x' ", saved: "'x'", read: table => table.columns[0].default_value },
  'a comment': { props: placeholder('email', 'Add a comment'), text: 'work address ', saved: 'work address', read: table => table.columns[0].comment },
};
const type = (field: string, value = FIELDS[field].text) => step(() => FIELDS[field].props().onChange({ target: { value } }));
const blur = (field: string) => step(() => { const { value, onBlur } = FIELDS[field].props(); onBlur({ target: { value: String(value) } }); });
const clickKey = (column: string) => step(() => find(props => props['aria-label']?.startsWith('Primary key'), column).onClick());
const setMore = (isOpen: boolean) => step(() => find(props => props.onOpenChange, 'email').onOpenChange(isOpen));
const hide = () => step(() => {
  Object.assign(document, { visibilityState: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
});
const isWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
const names = () => page.table.columns.map(({ name }) => name).join(' ');

/** Every way to leave a field that removes it before it can lose the focus. */
const REMOVE: Record<string, () => Promise<void>> = {
  'the editor closes': () => step(() => page.show({ editing: false })),
  'Back opens another file': () => step(() => page.show({ file: 'blog' })),
  'the app leaves the file': () => step(() => page.leaveFile()),
};
/** A hidden tab saves the text as well, because a phone can close it, but the field stays. */
const LEAVE: typeof REMOVE = { ...REMOVE, 'the tab is hidden': hide };

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
});
afterEach(async () => {
  await step(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  told.mockClear();
});

describe('BUG-188 text that is still being typed in the table editor', () => {
  const cases = Object.keys(LEAVE).flatMap(way => Object.keys(FIELDS).map(field => [field, way]));
  it.each(cases)('saves %s once in its own file when %s', async (field, way) => {
    await openEditor();
    await type(field);
    expect(sent).toEqual([]);
    await LEAVE[way]();
    await step(() => vi.runAllTimers());
    expect(sent).toMatchObject([{ file: 'shop', immediate: true }]);
    expect(FIELDS[field].read(sent[0].table)).toBe(FIELDS[field].saved ?? FIELDS[field].text);
    expect(isWarned()).toBe(false);
  });

  it.each(['a default value', 'a comment'])('saves %s once when Esc closes More settings, and shows it when they open again', async field => {
    await openEditor();
    await setMore(true);
    await type(field);
    await setMore(false);
    expect(FIELDS[field].read(page.table)).toBe(FIELDS[field].saved);
    await setMore(true);
    expect(FIELDS[field].props().value).toBe(FIELDS[field].saved);
    await setMore(false);
    await LEAVE['the editor closes']();
    expect(sent).toHaveLength(1);
  });

  it('is saved when an editor closes that shares no waiting edit with the app, as next to a Note', async () => {
    await openEditor({ isShared: false });
    await type('a column name');
    await LEAVE['the editor closes']();
    expect(names()).toBe('mail price status');
  });

  it('makes the page warn before it closes, until the field is left', async () => {
    await openEditor();
    expect(isWarned()).toBe(false);
    await type('a column name');
    expect(isWarned()).toBe(true);
    await blur('a column name');
    expect(isWarned()).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it.each([['a name that another column has', 'price'], ['an empty name', '']])('makes the page warn for %s too', async (_, text) => {
    await openEditor();
    await type('a column name', text);
    expect(isWarned()).toBe(true);
  });

  it.each(['alone', 'after a click that was sent in the meantime'])('is no edit once it is put back, %s', async order => {
    await openEditor();
    if (order !== 'alone') await clickKey('price');
    await type('a column name');
    await type('a column name', 'email');
    await step(() => vi.runAllTimers());
    expect(isWarned()).toBe(false);
    const before = sent.length;
    await LEAVE['the editor closes']();
    expect(sent).toHaveLength(before);
  });

  it.each(Object.keys(REMOVE))('gives a column its name back when another column has the new one and %s', async way => {
    await openEditor();
    await type('a column name', ' Price ');
    await LEAVE[way]();
    expect(sent).toEqual([]);
    expect(told.mock.calls).toEqual([['Column name "Price" already exists in this table']]);
  });

  it('gives a table its name back when another table has the new one', async () => {
    await openEditor();
    await type('the table name', 'Posts');
    await LEAVE['the app leaves the file']();
    expect(sent).toEqual([]);
    expect(told).toHaveBeenCalledOnce();
    expect(FIELDS['the table name'].props().value).toBe('users');
  });

  it.each(Object.keys(REMOVE).flatMap(way => ['the table name', 'a column name'].map(field => [field, way])))('does not empty %s when %s', async (field, way) => {
    await openEditor();
    await type(field, ' ');
    await LEAVE[way]();
    expect(sent).toEqual([]);
    expect(told).not.toHaveBeenCalled();
  });

  it('gives an added column a free name when its name is emptied, and still saves the column', async () => {
    await openEditor();
    await step(() => page.drawn.find(element => element.props.children?.type?.displayName === 'Plus')!.props.onClick());
    const added = page.drawn.filter(element => element.props['data-column-id']).at(-1)!.props['data-column-id'];
    await step(() => placeholder(added, 'Column name')().onChange({ target: { value: '' } }));
    await LEAVE['Back opens another file']();
    expect(sent).toHaveLength(1);
    expect(names()).toBe('email price status new_column');
  });

  it('goes out together with a click that still waits, as one step', async () => {
    await openEditor();
    await clickKey('price');
    await type('a column name');
    await LEAVE['the editor closes']();
    await step(() => vi.runAllTimers());
    expect(sent).toHaveLength(1);
    expect(page.table.columns.map(({ name, is_pk }) => [name, is_pk])).toEqual([['mail', false], ['price', true], ['status', false]]);
  });

  it('is not sent with a click before it, and still waits after that', async () => {
    await openEditor();
    await clickKey('price');
    await type('a column name');
    await step(() => vi.runAllTimers());
    expect(names()).toBe('email price status');
    expect(isWarned()).toBe(true);
    await LEAVE['the editor closes']();
    expect(sent).toHaveLength(2);
    expect(page.table.columns[0].name).toBe('mail');
    expect(page.table.columns[1].is_pk).toBe(true);
  });

  it('goes on top of the version that Undo or a teammate brought in the meantime', async () => {
    await openEditor();
    await type('a column name');
    await step(() => page.change({ ...users, columns: [...users.columns, column('phone')] }));
    await LEAVE['the editor closes']();
    expect(names()).toBe('mail price status phone');
  });

  it.each(Object.keys(FIELDS))('sends for %s exactly what a click outside the field sends', async field => {
    const results: Entity[] = [];
    for (const leave of [() => blur(field), LEAVE['Back opens another file']]) {
      if (results.length) await step(() => root.unmount());
      sent = [];
      await openEditor({ start: imported });
      await type(field);
      await leave();
      expect(sent).toHaveLength(1);
      results.push(sent[0].table);
    }
    expect(results[1]).toEqual(results[0]);
  });

  it('keeps an empty default value empty when only the ENUM values change', async () => {
    await openEditor({ start: imported });
    await type('ENUM values');
    await LEAVE['the editor closes']();
    expect(page.table.columns[2]).toEqual({ ...imported.columns[2], enum_values: 'a, b' });
  });

  // What the field shows when nothing was typed, and text that leaving the field turns into that again.
  const unchanged = [['a column name', 'email '], ['a comment', ''], ['a comment', ' '], ['a default value', 'NULL '], ['a default value', ''], ['a length', '']];
  const starts = [['a table made here', { ...users, columns: users.columns.map(item => ({ ...item, max_length: null })) }], ['an imported table', imported]] as const;
  it.each(starts.flatMap(([name, start]) => unchanged.map(([field, text]) => [field, text, name, start] as const)))('is no edit when %s becomes "%s" in %s', async (field, text, _, start) => {
    await openEditor({ start });
    await type(field, field === 'a length' ? '7' : 'x');
    expect(isWarned()).toBe(true);
    await type(field, text);
    expect(isWarned()).toBe(false);
    await blur(field);
    await type(field, text);
    await LEAVE['the tab is hidden']();
    await LEAVE['the editor closes']();
    expect(sent).toEqual([]);
  });

  it('is an edit when the spaces around a name on the canvas are removed', async () => {
    await openEditor({ start: { ...users, columns: [{ ...users.columns[0], name: 'email ' }, ...users.columns.slice(1)] } });
    await type('a column name', 'email');
    await LEAVE['the editor closes']();
    expect(names()).toBe('email price status');
  });

  const unusable = [['the table name', ' '], ['the table name', 'Posts'], ['a column name', ''], ['a column name', 'price']];
  it.each(unusable)('leaves %s "%s" in its field without a message while the tab is hidden, and takes it back when the field is left', async (field, text) => {
    await openEditor();
    await type(field, text);
    await hide();
    expect(FIELDS[field].props().value).toBe(text);
    expect(isWarned()).toBe(true);
    expect(told).not.toHaveBeenCalled();
    await LEAVE['the app leaves the file']();
    expect(FIELDS[field].props().value).toBe(field === 'the table name' ? 'users' : 'email');
    expect(told).toHaveBeenCalledTimes(text.trim() ? 1 : 0);
    expect(sent).toEqual([]);
  });

  it('still saves a click that waits when the tab is hidden with a name that cannot be used', async () => {
    await openEditor();
    await clickKey('price');
    await type('a column name', '');
    await hide();
    expect(sent).toHaveLength(1);
    expect(page.table.columns.map(({ name, is_pk }) => [name, is_pk])).toEqual([['email', false], ['price', true], ['status', false]]);
    expect(FIELDS['a column name'].props().value).toBe('');
    await type('a column name');
    await LEAVE['the editor closes']();
    await step(() => vi.runAllTimers());
    expect(names()).toBe('mail price status');
    expect(sent).toHaveLength(2);
  });

  it('does not change the text in the field when a hidden tab saves it, so that typing goes on', async () => {
    await openEditor();
    await type('a comment', 'work ');
    await hide();
    expect(page.table.columns[0].comment).toBe('work');
    expect(FIELDS['a comment'].props().value).toBe('work ');
    expect(isWarned()).toBe(false);
    await type('a comment', 'work address');
    expect(isWarned()).toBe(true);
    await blur('a comment');
    expect(page.table.columns[0].comment).toBe('work address');
    expect(sent).toHaveLength(2);
  });

  it('keeps a name waiting in a hidden tab when a teammate has just used it', async () => {
    await openEditor();
    await type('a column name', 'phone');
    await step(() => page.change({ ...users, columns: [...users.columns, column('phone')] }));
    await hide();
    expect(sent).toEqual([]);
    expect(told).not.toHaveBeenCalled();
    expect(isWarned()).toBe(true);
    expect(FIELDS['a column name'].props().value).toBe('phone');
  });
});
