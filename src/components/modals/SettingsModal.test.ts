import { act, createElement as h, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mounts the real Settings with the real React and tabs; `TestNode` below stands in for the DOM.
const app = vi.hoisted(() => ({ auth: {} as object, workspace: {} as object, answer: (_line: object) => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => app.auth }));
vi.mock('@/providers/WorkspaceProvider', () => ({ useWorkspace: () => app.workspace }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
vi.mock('@/components/ui/dialog', () => {
  const Part = ({ children }: { children: ReactNode }) => children;
  return { Dialog: Part, DialogContent: Part, DialogTitle: Part, DialogDescription: Part };
});
vi.mock('@/components/settings/AccountTab', () => ({ AccountTab: () => 'ACCOUNT PAGE' }));
vi.mock('@/components/settings/UsageTab', () => ({ UsageTab: () => 'USAGE PAGE' }));
vi.mock('@/lib/api', async original => ({
  ...await original<typeof import('@/lib/api')>(),
  apiFetch: async (url: string) => {
    if (url === '/api/guest/export') return new Promise(() => {});
    if (url !== '/api/guest/import') return Response.json([]);
    // The server reports an import line by line, as `app.answer` says.
    return new Response(new ReadableStream({
      start: stream => { app.answer = line => stream.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`)); },
    }));
  },
}));

import { createRoot, type Root } from 'react-dom/client';
import { SettingsModal } from './SettingsModal';

/** The parts of a DOM that React and the tabs use. */
class TestNode extends EventTarget {
  static DOCUMENT_POSITION_FOLLOWING = 4;
  childNodes: TestNode[] = [];
  parentNode: TestNode | null = null;
  attributes: Record<string, string> = {};
  style = { setProperty() {} };
  isConnected = true;
  constructor(public nodeType: number, public nodeName: string, public nodeValue = '') { super(); }
  get tagName() { return this.nodeName; }
  get ownerDocument() { return document; }
  /** What the user can read: a hidden tab has no text. */
  get textContent(): string { return 'hidden' in this.attributes ? '' : this.nodeValue + this.childNodes.map(child => child.textContent).join(''); }
  set textContent(text: string) { this.childNodes = text ? [new TestNode(3, '#text', text)] : []; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  removeAttribute(name: string) { delete this.attributes[name]; }
  compareDocumentPosition() { return TestNode.DOCUMENT_POSITION_FOLLOWING; }
  appendChild(child: TestNode) { return this.insertBefore(child, null); }
  insertBefore(child: TestNode, next: TestNode | null) {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: TestNode) {
    this.childNodes = this.childNodes.filter(node => node !== child);
    child.parentNode = null;
    return child;
  }
}

let root: Root;
let page: TestNode;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Node', TestNode);
  vi.stubGlobal('HTMLElement', TestNode);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLElement: TestNode, HTMLIFrameElement: class {}, matchMedia: () => new EventTarget() }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    createElement: (tag: string) => new TestNode(1, tag.toUpperCase()),
    createElementNS: (_: string, tag: string) => new TestNode(1, tag),
    createTextNode: (text: string) => new TestNode(3, '#text', text),
  }));
  vi.stubGlobal('sessionStorage', { getItem: () => null });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

function Settings() {
  const [isSettingsOpen, setIsSettingsOpen] = useState(true);
  const [settingsTab, setSettingsTab] = useState('account');
  app.workspace = { isSettingsOpen, setIsSettingsOpen, settingsTab, setSettingsTab };
  return h(SettingsModal);
}
const signIn = (user: object, isGuest = false) => act(async () => {
  app.auth = { isGuest, user };
  root.render(h(Settings));
});
async function open(user: object, { isGuest = false, runsIn = {} } = {}) {
  Object.assign(window, runsIn);
  page = new TestNode(1, 'DIV');
  root = createRoot(page as unknown as HTMLElement);
  await signIn(user, isGuest);
}

const all = (node: TestNode): TestNode[] => [node, ...node.childNodes.flatMap(all)];
const named = (attribute: string, value: string) => all(page).filter(node => node.attributes[attribute] === value).map(node => node.textContent);
const menu = () => named('data-sidebar', 'menu-button');
/** React keeps the props of an element on its node. */
function propsOf(nodeName: string, text = '') {
  const found = all(page).find(node => node.nodeName === nodeName && node.textContent === text);
  if (!found) throw new Error(`There is no ${nodeName} "${text}"`);
  return Object.entries(found).find(([key]) => key.startsWith('__reactProps'))![1];
}
const click = (name: string) => act(async () => propsOf('BUTTON', name).onClick({ nativeEvent: {} }));
const chooseFile = (content: object) => act(async () => {
  await propsOf('INPUT').onChange({ target: { files: [new File([JSON.stringify(content)], 'backup.json')] } });
});
const answer = (line: object) => act(async () => app.answer(line));

describe('DATA-011 Import & Export Data in Settings', () => {
  const superAdmin = { isSuperAdmin: true };

  it.each([
    ['a Self-host SuperAdmin', superAdmin, {}],
    ['the Desktop app', {}, { __TAURI__: {} }],
    ['the CLI', {}, { ERD_INSTALL_MODE: 'cli' }],
  ])('gives %s one menu, with a tab for each page', async (_, user, runsIn) => {
    await open(user, { runsIn });
    expect(menu().slice(-4)).toEqual(['Keymap', 'Import & Export Data', 'Database Backup', "What's New"]);

    await click('Import & Export Data');
    expect(named('role', 'tab')).toEqual(['Import Data', 'Export Data']);
    expect(page.textContent).toContain('Click to select a file');
    expect(page.textContent).not.toContain('Export JSON');

    await click('Export Data');
    expect(page.textContent).toContain('Export JSON');
    expect(page.textContent).not.toContain('Click to select a file');
  });

  it.each([
    ['a Guest', {}, { isGuest: true }],
    ['a member', {}, {}],
    ['a Cloud user', { ...superAdmin, isSso: true }, {}],
    ['a Cloud user in the Desktop app', { ...superAdmin, isSso: true }, { runsIn: { __TAURI__: {} } }],
  ])('does not show the menu to %s', async (_, user, options) => {
    await open(user, options);
    expect(menu()).toContain('Keymap');
    expect(menu().join()).not.toMatch(/import|export/i);
  });

  it('closes the page when the user is no longer SuperAdmin', async () => {
    await open(superAdmin);
    await click('Import & Export Data');
    await signIn({});
    expect(page.textContent).toContain('ACCOUNT PAGE');
    expect(named('role', 'tab')).toEqual([]);
  });

  it('keeps the progress and the result of an import while the other tab is open', async () => {
    await open(superAdmin);
    await click('Import & Export Data');
    await chooseFile({ data: { notes: [{}, {}] } });
    await click('Submit');
    await answer({ type: 'progress', phase: 'Importing notes', current: 1, total: 2 });
    await click('Export Data');
    expect(page.textContent).not.toContain('Importing notes');
    await click('Import Data');
    expect(page.textContent).toContain('Importing notes50%');

    await click('Export Data');
    await answer({ type: 'complete', summary: { projects: 0, notes: 2, diagrams: 0, entities: 0, columns: 0, relationships: 0, flowcharts: 0, drawings: 0, ai_chat_sessions: 0, ai_chat_messages: 0, skipped_existing: 0 } });
    await click('Import Data');
    expect(page.textContent).toContain('Import Completed');
    expect(page.textContent).toContain('2Notes');
  });

  it('still shows that an export is running after a look at the other tab', async () => {
    await open(superAdmin);
    await click('Import & Export Data');
    await click('Export Data');
    await click('Export JSON');
    await click('Import Data');
    await click('Export Data');
    expect(page.textContent).toContain('Exporting...');
  });
});

describe('ERD-014.17 Appearance is no longer a page of Settings', () => {
  it.each([
    ['a Guest', {}, { isGuest: true }, 'Keymap'],
    ['a member', {}, {}, 'ACCOUNT PAGE'],
    ['a Cloud user', { isSso: true }, {}, 'USAGE PAGE'],
  ])('opens another page for %s', async (_, user, options, first) => {
    await open(user, options);
    expect(menu().join()).not.toContain('Appearance');
    expect(page.textContent).toContain(first);
  });
});
