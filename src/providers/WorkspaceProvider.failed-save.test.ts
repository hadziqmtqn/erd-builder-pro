import { describe, expect, it } from 'vitest';
import { disk, server, told, dismissed, describeTables, page, wait, step, openShop, clickRequired, rename, open, isWarned } from './workspace-test-page';

const flow = '{"nodes":[{"id":"start"}],"edges":[]}';
const sketch = '{"elements":[{"id":"line"}]}';
const kinds = {
  ERD: { uid: 'shop', trash: () => step(() => { void page.workspace.deleteDiagram('shop').catch(() => {}); }), type: 'erd', path: '/diagrams/shop', edited: 'users(mail phone) orders(total)', edit: () => rename('email', 'mail'),
    read: (file: any) => describeTables(file.entities), shown: () => describeTables(page.tables) },
  Note: { uid: 'plan', trash: () => step(() => { void page.workspace.deleteNote('plan').catch(() => {}); }), type: 'notes', path: '/notes/plan', edited: '<p>New</p>', edit: () => step(() => page.workspace.handleNoteChange('<p>New</p>')),
    read: (file: any) => file.content, shown: () => page.workspace.activeNote?.content },
  Flowchart: { uid: 'flow', trash: () => step(() => { void page.workspace.deleteFlowchart('flow').catch(() => {}); }), type: 'flowchart', path: '/flowcharts/flow', edited: flow, edit: () => step(() => { void page.workspace.handleFlowchartChange([{ id: 'start' }], []); }),
    read: (file: any) => file.data, shown: () => page.workspace.activeFlowchart?.data },
  Drawing: { uid: 'sketch', trash: () => step(() => { void page.workspace.deleteDrawing('sketch').catch(() => {}); }), type: 'drawings', path: '/drawings/sketch', edited: sketch, edit: () => step(() => page.workspace.handleDrawingChange(sketch)),
    read: (file: any) => file.data, shown: () => page.workspace.activeDrawing?.data },
} as const;
const each = Object.keys(kinds).flatMap(kind => [[kind, 'signed in'], [kind, 'as a guest']]) as [keyof typeof kinds, string][];

async function openFile(kind: keyof typeof kinds, who = 'signed in') {
  const file = kinds[kind];
  await openShop({ isGuest: who === 'as a guest' });
  if (kind !== 'ERD') { await step(() => page.navigate(file.path)); await wait(2000); }
  told.mockClear();
  return { ...file, stored: () => file.read((server.auth.isGuest ? disk : server).files[file.uid]), id: `unsaved:${file.type}:${file.uid}` };
}
const messages = () => told.mock.calls.filter(([title]) => title === 'Your changes are not saved');
/** Another page of the workspace that needs no file. */
const away = '/trash';

describe('BUG-200 an edit that the browser does not store', () => {
  it.each(each)('is told, tried again and then stored: %s, %s', async (kind, who) => {
    const file = await openFile(kind, who);
    disk.isFull = true;
    await file.edit();
    await wait(2500);
    expect(messages()).toHaveLength(1);
    expect(messages()[0][1]).toMatchObject({ id: file.id, duration: Infinity, action: { label: 'Try again' },
      description: 'Your browser could not store them. Its storage may be full. Keep this tab open while we keep trying.' });
    expect(isWarned()).toBe(true);
    expect(file.stored()).not.toBe(file.edited);
    dismissed.mockClear();
    disk.isFull = false;
    await wait(8000);
    expect(file.stored()).toBe(file.edited);
    expect(dismissed).toHaveBeenCalledWith(file.id);
    expect(isWarned()).toBe(false);
    expect(told.mock.calls.filter(([title]) => title !== 'Your changes are not saved')).toEqual([]);
  });

  it.each(each.flatMap(([kind, who]) => [[kind, who, 'after the message', 2500], [kind, who, 'at once', 50]] as const))('keeps its file open when a link leads away: %s, %s, %s', async (kind, who, _, delay) => {
    const file = await openFile(kind, who);
    disk.isFull = true;
    await file.edit();
    await wait(delay);
    await step(() => page.navigate(away));
    await wait(1000);
    expect(page.path).toBe(file.path);
    expect(file.shown()).toBe(file.edited);
    expect(messages().length).toBeGreaterThan(0);
    disk.isFull = false;
    await step(() => page.navigate(away));
    await wait(3000);
    expect(page.path).toBe(away);
    expect(file.stored()).toBe(file.edited);
    expect(isWarned()).toBe(false);
  });

  it.each(each)('leaves nothing behind when it is stored after a link was held back: %s, %s', async (kind, who) => {
    const file = await openFile(kind, who);
    disk.isFull = true;
    await file.edit();
    await wait(50);
    await step(() => page.navigate(away));
    await wait(1000);
    disk.isFull = false;
    await wait(40000);
    expect(page.path).toBe(file.path);
    expect(file.stored()).toBe(file.edited);
    expect(page.workspace.isLocalSaving).toBe(false);
    expect(isWarned()).toBe(false);
    if (kind !== 'ERD') return;
    // Its edit is done: the file that opens next is not saved in its place.
    await open('blog');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(server.saves.filter(({ uid }) => uid === 'blog')).toEqual([]);
  });

  it('waits 5 s, 10 s and then 30 s between its tries, and a click on Try again does not wait', async () => {
    await openFile('Note');
    disk.isFull = true;
    await step(() => page.workspace.handleNoteChange('<p>New</p>'));
    await wait(1000);
    const tries = async (ms: number) => { const before = disk.refusals; await wait(ms); return disk.refusals - before; };
    expect(disk.refusals).toBe(1);
    expect([await tries(4000), await tries(1000), await tries(9000), await tries(1500), await tries(28000), await tries(2500), await tries(27000), await tries(3000)])
      .toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    disk.isFull = false;
    await step(() => messages().at(-1)![1].action.onClick(new Event('click', { cancelable: true })));
    await wait(1500);
    expect(server.files.plan.content).toBe('<p>New</p>');
  });

  it('is tried again when the tab is opened again', async () => {
    const file = await openFile('ERD');
    disk.isFull = true;
    await file.edit();
    await wait(18000);
    disk.isFull = false;
    await step(() => document.dispatchEvent(new Event('visibilitychange')));
    await wait(2000);
    expect(file.stored()).toBe(file.edited);
  });

  it.each([['signed in', false], ['as a guest', true]])('never comes back over a newer edit, %s', async (who) => {
    const file = await openFile('ERD', who as string);
    disk.isFull = true;
    await file.edit();
    await wait(2000);
    disk.isFull = false;
    await clickRequired('phone');
    await wait(60000);
    expect(file.stored()).toBe('users(mail phone!) orders(total)');
    expect(messages()).toHaveLength(1);
  });

  it.each([['a click in the table editor', () => clickRequired('phone'), 'users(email phone!) orders(total)'], ['a renamed column', () => rename('email', 'mail'), 'users(mail phone) orders(total)']] as const)('stays when another ERD is opened from a tab: %s', async (_, edit, edited) => {
    await openFile('ERD');
    disk.isFull = true;
    await edit();
    await wait(2000);
    await open('blog');
    await wait(2000);
    expect(page.path).toBe('/diagrams/shop');
    expect(describeTables(page.tables)).toBe(edited);
    disk.isFull = false;
    await open('blog');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(describeTables(server.files.shop.entities)).toBe(edited);
    expect(describeTables(server.files.blog.entities)).toBe('posts(title)');
  });

  it.each(['ERD', 'Note', 'Flowchart', 'Drawing'] as const)('stays on screen when its file is refreshed, and is stored later: %s', async kind => {
    const file = await openFile(kind);
    disk.isFull = true;
    await file.edit();
    await wait(2500);
    await step(() => { void page.workspace.refreshActiveDocument(); });
    await wait(1000);
    expect(file.shown()).toBe(file.edited);
    disk.isFull = false;
    await wait(16000);
    expect(file.stored()).toBe(file.edited);
  });

  it.each(['ERD', 'Note', 'Flowchart'] as const)('makes way for Load latest, and is not stored over it: %s', async kind => {
    const file = await openFile(kind);
    const before = file.stored();
    disk.isFull = true;
    await file.edit();
    await wait(2500);
    disk.isFull = false;
    await step(() => { void page.workspace.replaceActiveDocument(); });
    await wait(40000);
    expect(file.shown()).toBe(before);
    expect(file.stored()).toBe(before);
    expect(isWarned()).toBe(false);
    expect(dismissed).toHaveBeenCalledWith(file.id);
  });

  it.each(each)('no longer keeps its file open once that file is in the Trash: %s, %s', async (kind, who) => {
    const file = await openFile(kind, who);
    disk.isFull = true;
    await file.edit();
    await wait(2500);
    expect(isWarned()).toBe(true);
    disk.isFull = false;
    await file.trash();
    await wait(500);
    disk.isFull = true;
    dismissed.mockClear();
    await step(() => page.navigate(away));
    await wait(500);
    expect(page.path).toBe(away);
    expect(isWarned()).toBe(false);
    await wait(40000);
    expect(dismissed).not.toHaveBeenCalled();
    expect(isWarned()).toBe(false);
  });

  it.each(each)('cannot take its file out of the Trash, or hold the page, when it is tried during the delete: %s, %s', async (kind, who) => {
    const file = await openFile(kind, who);
    disk.isFull = true;
    await file.edit();
    await wait(2500);
    Object.assign(disk, { isFull: false, delay: 30 });
    await file.trash();
    await wait(20);
    await step(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await wait(3000);
    if (who === 'as a guest') expect(disk.files[file.uid].is_deleted).toBe(true);
    expect(isWarned()).toBe(false);
  });

  it.each(each)('is told again for a file that came back from the Trash: %s, %s', async (kind, who) => {
    const file = await openFile(kind, who);
    await file.trash();
    await wait(1000);
    await step(() => page.navigate(away));
    await wait(1000);
    if (who === 'as a guest') disk.files[file.uid].is_deleted = false;
    await step(() => page.navigate(file.path));
    await step(() => { void page.workspace[`handle${kind === 'ERD' ? 'Diagram' : kind}Select`](file.uid); }); // as the editor route does
    await wait(2000);
    if (kind === 'ERD') await step(() => page.editTable('users'));
    disk.isFull = true;
    await file.edit();
    await wait(2500);
    expect(messages()).toHaveLength(1);
    expect(isWarned()).toBe(true);
  });

  it('does not hold the page for an edit made just before its file went to the Trash', async () => {
    const file = await openFile('ERD');
    disk.isFull = true;
    await file.edit();
    await file.trash();
    await wait(3000);
    expect(isWarned()).toBe(false);
    await step(() => page.navigate(away));
    await wait(500);
    expect(page.path).toBe(away);
  });

  it.each(each)('is not given up when its file could not be deleted: %s, %s', async (kind, who) => {
    const file = await openFile(kind, who);
    disk.isFull = true;
    server.refuse = () => Response.json({}, { status: 500 });
    await file.edit();
    await wait(2500);
    await file.trash();
    await wait(1000);
    expect(isWarned()).toBe(true);
    disk.isFull = false;
    server.refuse = null;
    await wait(40000);
    expect(file.stored()).toBe(file.edited);
  });
});

describe('BUG-200 an edit that the server does not take', () => {
  const failing = () => Response.json({}, { status: 500 });

  it.each(['ERD', 'Note', 'Flowchart', 'Drawing'] as const)('is sent again every 30 s without a red message: %s', async kind => {
    const file = await openFile(kind);
    let requests = 0;
    server.refuse = () => { requests++; return failing(); };
    await file.edit();
    await wait(5000);
    expect(page.workspace.syncError).toBe(true);
    expect(isWarned()).toBe(false);
    expect(messages()).toEqual([]);
    const before = requests;
    await wait(30000);
    expect(requests).toBe(before + 1);
    expect(page.workspace.syncError).toBe(true);
    server.refuse = null;
    await wait(31000);
    expect(file.stored()).toBe(file.edited);
    expect(page.workspace.syncError).toBe(false);
  });

  it('does not keep the file open', async () => {
    const file = await openFile('ERD');
    server.refuse = failing;
    await file.edit();
    await wait(3000);
    await step(() => page.navigate(away));
    await wait(1000);
    expect(page.path).toBe(away);
  });

  it('is still shown as not sent after HTTP 429, and is sent again 30 s later', async () => {
    const file = await openFile('Note');
    server.refuse = () => Response.json({}, { status: 429 });
    await file.edit();
    await wait(3000);
    expect(page.workspace.syncError).toBe(true);
    server.refuse = null;
    await wait(31000);
    expect(file.stored()).toBe(file.edited);
    expect(page.workspace.syncError).toBe(false);
  });

  it.each([403, 404])('is not sent again by itself after HTTP %s, but it is after a click', async status => {
    const file = await openFile('Note');
    let requests = 0;
    server.refuse = () => { requests++; return Response.json({}, { status }); };
    await file.edit();
    await wait(3000);
    const before = requests;
    await wait(120000);
    expect(requests).toBe(before);
    expect(page.workspace.syncError).toBe(true);
    server.refuse = null;
    await step(() => { void page.workspace.syncDrafts(); });
    await wait(1000);
    expect(file.stored()).toBe(file.edited);
    expect(page.workspace.syncError).toBe(false);
  });

  it('is not called a conflict when the browser could not note that the upload worked', async () => {
    await openFile('Note');
    await step(() => page.workspace.handleNoteChange('<p>One</p>'));
    disk.failsToMark = true;
    await wait(3000);
    expect(server.files.plan).toMatchObject({ content: '<p>One</p>', version: 2 });
    await step(() => page.workspace.handleNoteChange('<p>Two</p>'));
    await wait(3000);
    disk.failsToMark = false;
    await wait(31000);
    expect(server.files.plan).toMatchObject({ content: '<p>Two</p>', version: 3 });
    expect(told).not.toHaveBeenCalled();
    expect([...disk.drafts.values()].some(draft => draft.sync_pending)).toBe(false);
  });
});
