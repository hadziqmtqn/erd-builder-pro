import { createElement as h, useCallback, useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The canvas of the real FlowchartView, taken from its frame instead of drawn, because there is no DOM.
const card = vi.hoisted(() => ({ children: null as any }));
vi.mock('@/components/FileCanvas', () => ({ FileCanvas: ({ children }: any) => { card.children = children; return null; } }));

// Beside the canvas, and drawn with real elements.
vi.mock('@/components/flowchart/FlowchartPanel', () => ({ FlowchartPanel: () => null }));
vi.mock('@/hooks/useERDPanelPlace', () => ({ useERDPanelPlace: () => ({ setArea() {}, side: 'right', beside: 0, isMeasured: false }) }));

import { commands, Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { FlowchartView } from '@/components/views/FlowchartView';
import { AIActionProvider } from '@/contexts/AIActionContext';
import { htmlContent, useNoteContentRequests } from '@/hooks/useNoteContentRequests';
import { useWorkspace } from './WorkspaceContext';
import { disk, editors, openShop, page, server, step, wait } from './workspace-test-page';

// ── Flowchart ──
const symbol = (id: string, label: string, x = 0) => ({ id, type: 'custom', position: { x, y: 0 }, data: { label, shape: 'rectangle', color: '#fff' } });
const flowData = (first: string, second: string, x = 0) => JSON.stringify({ nodes: [symbol('a', first, x), symbol('b', second)], edges: [] });
function FlowchartPage() {
  const { activeFlowchartId, activeFlowchart, handleFlowchartChange, saveFlowchart, triggerDebouncedSync } = useWorkspace();
  return activeFlowchart?.data == null ? null : h(AIActionProvider, { children:
    h(FlowchartView, { activeFlowchartId, activeFlowchart, handleFlowchartChange, saveFlowchart, triggerDebouncedSync }) });
}
function find(node: any, matches: (props: any) => boolean): any {
  if (Array.isArray(node)) { for (const child of node) { const found = find(child, matches); if (found) return found; } return; }
  if (!node?.props) return;
  return matches(node.props) ? node.props : find(node.props.children, matches);
}
const canvas = () => find(card.children, props => 'onNodesChange' in props);
const describeCanvas = (nodes: any[]) => nodes.map(node => `${node.data.label}@${node.position.x}`).join(' ');
const press = (name: 'undo' | 'redo') => step(() => { const tools = find(card.children, props => 'canUndo' in props); if (name === 'undo' ? tools.canUndo : tools.canRedo) tools[name](); });
const drag = async (id: string, x: number) => {
  await step(() => canvas().onNodeDragStart());
  await step(() => canvas().onNodesChange([{ type: 'position', id, position: { x, y: 0 }, dragging: true }]));
  await step(() => canvas().onNodesChange([{ type: 'position', id, position: { x, y: 0 }, dragging: false }]));
  await step(() => canvas().onNodeDragStop());
};

// ── Note: the real editor with its history, without a DOM. Its content is paragraphs of plain text. ──
const toDoc = (html: string) => ({ type: 'doc', content: [...html.matchAll(/<p>(.*?)<\/p>/g)].map(([, text]) => ({ type: 'paragraph', ...(text && { content: [{ type: 'text', text }] }) })) });
const PlainHtml = Extension.create({
  name: 'plainHtml',
  addCommands: () => ({ setContent: (html: any, options: any) => commands.setContent(toDoc(html) as any, options) }),
});
let note: Editor;
function createEditor(html: string) {
  note = new Editor({ element: null, extensions: [StarterKit, PlainHtml], content: toDoc(html) });
  // As an editor on a page.
  Object.defineProperty(note, 'isDestroyed', { value: false });
  note.view.updateState(note.state.reconfigure({ plugins: note.extensionManager.plugins }));
  note.getHTML = () => note.getJSON().content!.map(({ content }: any) => `<p>${content?.[0].text ?? ''}</p>`).join('');
  return note;
}
function NoteEditor({ content }: { content: string }) {
  const workspace = useWorkspace();
  const [editor] = useState(() => createEditor(content));
  const onChangeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const recentLocalContentRef = useRef<string[]>([]);
  const change = useRef(workspace.handleNoteChange);
  change.current = workspace.handleNoteChange;
  // As in TiptapEditor.
  const reportChange = useCallback(() => {
    onChangeTimeoutRef.current = null;
    recentLocalContentRef.current.unshift(htmlContent(editor.getHTML()));
    change.current(editor.getHTML());
  }, [editor]);
  useNoteContentRequests({ editor, content, documentUid: 'plan', onChangeTimeoutRef, recentLocalContentRef, reportChange, edits: workspace.noteEdits });
  useEffect(() => {
    const typed = () => { clearTimeout(onChangeTimeoutRef.current!); onChangeTimeoutRef.current = setTimeout(reportChange, 150); };
    editor.on('update', typed);
    return () => { editor.off('update', typed); };
  }, [editor, reportChange]);
  return null;
}
function NotePage() {
  const { activeNote, isNoteItemLoading } = useWorkspace();
  return isNoteItemLoading || activeNote?.content == null ? null : h(NoteEditor, { content: activeNote.content });
}
const type = (text: string, at = 1) => step(() => note.view.dispatch(note.state.tr.insertText(text, at)));

const kinds = {
  Flowchart: {
    uid: 'flow', type: 'flowchart', path: '/flowcharts/flow', field: 'data',
    old: flowData('One', 'Two'), theirs: flowData('One', 'Theirs'), newest: flowData('Newest', 'Theirs'),
    shown: () => describeCanvas(canvas().nodes), edit: () => drag('a', 50), editAgain: () => drag('b', 90),
    undo: () => press('undo'), redo: () => press('redo'),
    describe: (data: string) => describeCanvas(JSON.parse(data).nodes),
    draft: (data: string) => JSON.stringify({ title: 'Flow', data, project_id: null }),
    text: { old: 'One@0 Two@0', edited: 'One@50 Two@0', theirs: 'One@0 Theirs@0', theirsEdited: 'One@50 Theirs@0', theirsEditedAgain: 'One@50 Theirs@90', editedAgain: 'One@50 Two@90', newest: 'Newest@0 Theirs@0' },
  },
  Note: {
    uid: 'plan', type: 'notes', path: '/notes/plan', field: 'content',
    old: '<p>One</p><p>Two</p>', theirs: '<p>One</p><p>Theirs</p>', newest: '<p>Newest</p><p>Theirs</p>',
    shown: () => note.getHTML(), edit: () => type('My '), editAgain: () => type('Again '),
    undo: () => step(() => note.commands.undo()), redo: () => step(() => note.commands.redo()),
    describe: (content: string) => content,
    draft: (content: string) => JSON.stringify({ title: 'Plan', content, project_id: null }),
    text: { old: '<p>One</p><p>Two</p>', edited: '<p>My One</p><p>Two</p>', theirs: '<p>One</p><p>Theirs</p>', theirsEdited: '<p>My One</p><p>Theirs</p>', theirsEditedAgain: '<p>Again My One</p><p>Theirs</p>', editedAgain: '<p>Again My One</p><p>Two</p>', newest: '<p>Newest</p><p>Theirs</p>' },
  },
} as const;
type Kind = keyof typeof kinds;

const channels: EventTarget[] = [];
beforeEach(() => {
  editors.flowcharts = FlowchartPage;
  editors.notes = NotePage;
  channels.length = 0;
  // What Tiptap reads before it finds `element: null`.
  Object.assign(document, { createElement: () => ({ style: {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, closest: () => null, querySelector: () => null }) });
  Object.assign(navigator, { platform: '', userAgent: '' });
  vi.stubGlobal('BroadcastChannel', class extends EventTarget { constructor() { super(); channels.push(this); } postMessage() {} close() {} });
});
afterEach(() => { for (const path of Object.keys(editors)) delete editors[path]; });

async function openFile(kind: Kind, isGuest = false) {
  const file = kinds[kind];
  await openShop({ isGuest });
  const store = isGuest ? disk : server;
  // The list says that the file is newer than any draft, so coming back to the tab loads it again.
  store.files[file.uid] = { ...store.files[file.uid], [file.field]: file.old, updated_at: '2100-01-01T00:00:00Z' };
  await step(() => page.navigate(file.path));
  await wait(2000);
  expect(file.shown()).toBe(file.text.old);
  return {
    ...file,
    /** Someone else saves the file. */
    savedElsewhere: (content: string = file.theirs) => { const current = server.files[file.uid]; server.files[file.uid] = { ...current, [file.field]: content, version: current.version + 1 }; },
    stored: () => file.describe(store.files[file.uid][file.field]),
    /** Undo as often as possible never shows or saves anything but this. */
    undoStaysAt: async (text: string) => {
      for (let i = 0; i < 5; i++) await file.undo();
      expect(file.shown()).toBe(text);
      await wait(4000);
      expect(file.describe(store.files[file.uid][file.field])).toBe(text);
    },
  };
}
const loadLatest = async () => { await step(() => { void page.workspace.replaceActiveDocument(); }); await wait(1000); };
const refresh = async () => { await step(() => { void page.workspace.refreshActiveDocument(); }); await wait(1000); };
const comeBackToTheTab = async () => {
  await step(() => window.dispatchEvent(new Event('blur')));
  await wait(120_000);
  await step(() => window.dispatchEvent(new Event('focus')));
  await wait(1000);
};

describe.each(Object.keys(kinds) as Kind[])('BUG-207 Undo in a %s', kind => {
  it('does not bring back what Load latest replaced, and works for what is edited after it', async () => {
    const file = await openFile(kind);
    file.savedElsewhere();
    await file.edit();
    await wait(4000); // The server refuses it.
    expect(file.stored()).toBe(file.text.theirs);
    await loadLatest();
    expect(file.shown()).toBe(file.text.theirs);
    await file.undoStaysAt(file.text.theirs);

    await file.edit();
    await wait(4000);
    await file.editAgain();
    expect(file.shown()).toBe(file.text.theirsEditedAgain);
    await file.undo();
    expect(file.shown()).toBe(file.text.theirsEdited);
    await file.redo();
    expect(file.shown()).toBe(file.text.theirsEditedAgain);
    await file.undoStaysAt(file.text.theirs);
  });

  it('cannot redo an edit from before the load either', async () => {
    const file = await openFile(kind);
    await file.edit();
    await wait(4000);
    await file.undo();
    await wait(4000);
    file.savedElsewhere();
    await loadLatest();
    await file.redo();
    expect(file.shown()).toBe(file.text.theirs);
  });

  it.each([['a refresh', refresh], ['coming back to the tab', comeBackToTheTab]] as const)('does not bring back what %s replaced', async (_, reload) => {
    const file = await openFile(kind);
    await file.edit();
    await wait(4000);
    file.savedElsewhere();
    await reload();
    expect(file.shown()).toBe(file.text.theirs);
    await file.undoStaysAt(file.text.theirs);
    file.savedElsewhere(file.newest);
    await refresh();
    expect(file.shown()).toBe(file.text.newest);
    await file.undoStaysAt(file.text.newest);
  });

  it.each([['signed in', false], ['as a guest', true]] as const)('does not bring back what an edit in another tab replaced, %s', async (_, isGuest) => {
    const file = await openFile(kind, isGuest);
    await file.edit();
    await wait(4000);
    if (isGuest) disk.files[file.uid] = { ...disk.files[file.uid], [file.field]: file.theirs };
    else disk.drafts.set(`${file.type}:${file.uid}`, { type: file.type, id: file.uid, data: file.draft(file.theirs), sync_pending: true, base_version: 2, updated_at: Date.now() });
    await step(() => { for (const channel of channels) channel.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'DRAFT_UPDATED', payload: { type: file.type, id: file.uid, senderId: 'another tab' } } })); });
    await wait(1000);
    expect(file.shown()).toBe(file.text.theirs);
    for (let i = 0; i < 5; i++) await file.undo();
    expect(file.shown()).toBe(file.text.theirs);
  });

  it('still goes back over every edit after the auto-save and a refresh that brings nothing new', async () => {
    const file = await openFile(kind);
    await file.edit();
    await wait(4000);
    await file.editAgain();
    await wait(4000);
    expect(file.stored()).toBe(file.text.editedAgain);
    await refresh();
    await comeBackToTheTab();
    // Only the name was changed elsewhere.
    server.files[file.uid] = { ...server.files[file.uid], title: 'Renamed', version: server.files[file.uid].version + 1 };
    await refresh();
    await file.undo();
    expect(file.shown()).toBe(file.text.edited);
    await wait(4000);
    await file.undo();
    expect(file.shown()).toBe(file.text.old);
    await file.redo();
    await file.redo();
    expect(file.shown()).toBe(file.text.editedAgain);
    await wait(4000);
    expect(file.stored()).toBe(file.text.editedAgain);
  });

  it('takes back an edit that a refresh kept, and leaves the newer version on the server alone', async () => {
    const file = await openFile(kind);
    await file.edit();
    await wait(200);
    file.savedElsewhere();
    await refresh();
    expect(file.shown()).toBe(file.text.edited);
    await wait(4000);
    await file.undo();
    expect(file.shown()).toBe(file.text.old);
    await wait(4000);
    expect(file.stored()).toBe(file.text.theirs);
  });
});

it('BUG-207 Undo still takes back a change of the AI Assistant in a Note', async () => {
  const file = await openFile('Note');
  await file.edit();
  await wait(4000);
  await step(() => {
    page.workspace.handleNoteChange('<p>From the AI</p>');
    void page.workspace.saveNote({ ...page.workspace.activeNote, content: '<p>From the AI</p>' });
  });
  await wait(4000);
  expect(file.shown()).toBe('<p>From the AI</p>');
  await file.undo();
  expect(file.shown()).toBe(file.text.edited);
  await file.undo();
  expect(file.shown()).toBe(file.text.old);
});

it('BUG-207 Undo right after a Note is opened changes nothing', async () => {
  const file = await openFile('Note');
  await file.undoStaysAt(file.text.old);
});
