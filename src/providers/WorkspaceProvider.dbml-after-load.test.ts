import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbmlToERD } from '@/lib/dbml-converter';
import type { Entity } from '@/types';
import { clickRequired, describeTables, disk, open, openShop, page, saved, server, step, table, wait } from './workspace-test-page';

const users = (note: string, email = 'email VARCHAR') => `// ${note}\nTable users {\n  ${email}\n  phone VARCHAR\n}\n`;
const orders = 'Table orders {\n  total VARCHAR\n}\n';
/** What this browser saved last. */
const mine = `${users('Mine')}\n${orders}`;
/** What someone else saved, or what the restored version holds: another comment, and a group that only the text has. */
const theirs = `${users('Theirs')}\n${orders}\nTableGroup shop {\n  users\n  orders\n}\n`;
const withRequiredEmail = (text: string) => text.replace('email VARCHAR', 'email VARCHAR [not null]');

const channels: EventTarget[] = [];
beforeEach(() => {
  channels.length = 0;
  vi.stubGlobal('BroadcastChannel', class extends EventTarget { constructor() { super(); channels.push(this); } postMessage() {} close() {} });
});

const files = (isGuest: boolean) => (isGuest ? disk : server).files;
const text = (isGuest = false) => files(isGuest).shop.dbml_source;
/** The text that the DBML drawer gets. */
const drawerText = () => (page.workspace.activeDiagram as any).dbml_source;
const saveCanvas = (tables: Entity[], options?: { dbmlSource: string }) => step(() => {
  const { viewportRef, saveDiagram, triggerDebouncedSync } = page.workspace;
  const nodes = tables.map(data => ({ id: data.id, type: 'entity', position: { x: data.x, y: data.y }, data }));
  void saveDiagram(nodes, [], viewportRef.current, options).then(triggerDebouncedSync);
});
/** Apply in the DBML drawer. */
const applyText = (dbmlSource: string) => saveCanvas(page.tables, { dbmlSource });
/** Opens the ERD and saves `mine` as its text. */
async function openWithMine(isGuest = false) {
  await openShop({ isGuest });
  await applyText(mine);
  await wait(3000);
  expect(text(isGuest)).toBe(mine);
  expect(drawerText()).toBe(mine);
}
const saveElsewhere = (change: object = { dbml_source: theirs }, isGuest = false) => {
  const file = files(isGuest).shop;
  files(isGuest).shop = { ...file, ...change, version: file.version + 1 };
};
const editCanvas = async () => { await clickRequired('email'); await wait(4000); };

const reloads = {
  'Restore version or Load latest from its panel': () => page.workspace.replaceActiveDocument(),
  'Load latest from the message': () => { window.dispatchEvent(new Event('document-conflict-resolved')); },
  Refresh: () => page.workspace.refreshActiveDocument(),
  'an edit in another tab': () => channels.forEach(channel => channel.dispatchEvent(
    Object.assign(new Event('message'), { data: { type: 'DRAFT_UPDATED', payload: { type: 'erd', id: 'shop', senderId: 'another tab' } } }),
  )),
};
const reload = async (how: keyof typeof reloads) => { await step(() => { void reloads[how](); }); await wait(1000); };

describe('BUG-152 The DBML text after an ERD is loaded again', () => {
  it.each(Object.keys(reloads) as (keyof typeof reloads)[])('is the loaded one in the next canvas save, after %s', async how => {
    await openWithMine();
    saveElsewhere();
    await reload(how);
    expect(drawerText()).toBe(theirs);

    await editCanvas();
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(text()).toBe(withRequiredEmail(theirs));
    expect(drawerText()).toBe(withRequiredEmail(theirs));
  });

  it('is the loaded one after an edit in another tab of a guest', async () => {
    await openWithMine(true);
    saveElsewhere(undefined, true);
    await reload('an edit in another tab');
    expect(drawerText()).toBe(theirs);
    await editCanvas();
    expect(text(true)).toBe(withRequiredEmail(theirs));
  });

  it('is the loaded one when the file is closed and opened again', async () => {
    await openWithMine();
    await open('blog');
    await wait(1000);
    saveElsewhere();
    await open('shop');
    await wait(1000);
    expect(drawerText()).toBe(theirs);
    await step(() => page.editTable('users'));
    await editCanvas();
    expect(text()).toBe(withRequiredEmail(theirs));
  });

  it('is that of the unsent draft while the canvas shows the draft', async () => {
    await openWithMine();
    server.refuse = () => Response.json({}, { status: 503 });
    const newer = mine.replace('// Mine', '// Not sent yet');
    await applyText(newer);
    await wait(500);
    await reload('Refresh');
    expect(drawerText()).toBe(newer);

    server.refuse = null;
    await editCanvas();
    expect(text()).toBe(withRequiredEmail(newer));
  });

  it('stays when the file could not be loaded', async () => {
    await openWithMine();
    server.answer = () => Response.json({}, { status: 500 });
    await reload('Refresh');
    expect(drawerText()).toBe(mine);
    await editCanvas();
    expect(text()).toBe(withRequiredEmail(mine));
  });

  it('is not the one from before the last table was deleted here', async () => {
    await openWithMine();
    // Without a comment outside the tables, nothing of the text is left when they are gone.
    await applyText(mine.replace('// Mine\n', '').replace('phone VARCHAR', 'phone VARCHAR // Mine'));
    await wait(3000);
    await step(() => page.editTable(null));
    await saveCanvas([]);
    await wait(3000);
    expect(text()).toBe('');
    // The restored version has the tables, but nobody wrote text for it.
    saveElsewhere({ entities: [table('users', 'email', 'phone')], dbml_source: '' });
    await reload('Restore version or Load latest from its panel');
    expect(describeTables(page.tables)).toBe('users(email phone)');
    await step(() => page.editTable('users'));
    await editCanvas();
    expect(saved('shop')).toBe('users(email! phone)');
    expect(text()).toBe('');
  });

  it('describes the canvas that is saved with it', async () => {
    await openWithMine();
    saveElsewhere();
    await reload('Refresh');
    await editCanvas();
    const { nodes } = dbmlToERD(text());
    expect(describeTables(nodes.map(node => node.data))).toBe(saved('shop'));
  });
});
