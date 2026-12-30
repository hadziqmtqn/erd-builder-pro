import { act, Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const told = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast: told }));
vi.mock('@/lib/localPersistence', () => ({ localPersistence: { clearAllPendingSyncs: async () => {} } }));

import { DataImport } from './DataImport';
import { ImportExportTab } from './ImportExportTab';

function elements(node: ReactNode): ReactElement<any>[] {
  const found: ReactElement<any>[] = [];
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) found.push(child, ...elements(child.props.children));
  });
  return found;
}
const text = (node: ReactNode): string => Children.toArray(node)
  .map(child => isValidElement<{ children?: ReactNode }>(child) ? text(child.props.children) : String(child)).join('');

let page: ReactNode;
/** The real panel in real React. Its elements are read, not drawn, because there is no DOM here. */
function Panel() {
  page = DataImport();
  return null;
}
const fileInput = () => elements(page).find(({ props }) => props.type === 'file')?.props;

let root: Root;
const step = (run: () => unknown) => act(async () => { await run(); });
const choose = (name: string, content = 'SQLite format 3\0') =>
  step(() => fileInput().onChange({ target: { files: [new File([content], name)] } }));

async function open(windowProps: object) {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }, windowProps));
  await step(() => root.render(createElement(Panel)));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  vi.stubGlobal('sessionStorage', { getItem: () => null });
  const noElement = { nodeType: 1, tagName: 'DIV', addEventListener() {}, removeEventListener() {}, ownerDocument: document };
  root = createRoot(noElement as unknown as HTMLElement);
});
afterEach(async () => {
  await step(() => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const INSTALLED: [string, object][] = [['Desktop', { __TAURI_INTERNALS__: {} }], ['the CLI', { ERD_INSTALL_MODE: 'cli' }]];
const WHERE: [string, object][] = [...INSTALLED, ['Self-host', {}]];

describe('BUG-214 Import Data takes JSON only', () => {
  const DATABASE_FILES = ['data.db', 'data.sqlite', 'DATA.SQLITE3'];
  it.each(INSTALLED.flatMap(([where, props]) => DATABASE_FILES.map(name => [name, where, props] as const)))(
    'sends %s to Import Database in %s', async (name, _where, props) => {
      await open(props);
      await choose(name);
      expect(told.error.mock.calls).toEqual([['Import Data reads .json files only. To restore a database file, open Database Backup → Import Database.']]);
      expect(fileInput(), 'the file is not taken').toBeDefined();
    });

  it('does not name Import Database on Self-host, which has no such button', async () => {
    await open({});
    await choose('data.db');
    expect(told.error.mock.calls).toEqual([['Unsupported file type ".db". Please select a .json file.']]);
  });

  it.each(WHERE)('offers only .json in %s and still takes it', async (_where, props) => {
    await open(props);
    expect(fileInput().accept).toBe('.json');
    expect(text(page)).not.toMatch(/\.db|sqlite|database/i);
    await choose('export.json', JSON.stringify({ data: { projects: [{ id: 1 }], notes: [{ id: 1 }] } }));
    expect(told.error).not.toHaveBeenCalled();
    expect(text(page)).toContain('Import Preview');
  });

  it('promises no database file on the Import & Export page', () => {
    expect(text(ImportExportTab())).toContain('Import Data');
    expect(text(ImportExportTab())).not.toMatch(/\.db|sqlite|database/i);
  });
});
