import { describe, expect, it, vi } from 'vitest';
import { disk, server, told, table, describeTables, page, wait, step, openShop, clickRequired, rename, open, saved, isWarned, uploads } from './workspace-test-page';

describe('BUG-183 an edit that waits in the table editor', () => {
  it.each([['signed in', false], ['as a guest', true]])('is saved in its own file when another ERD opens at once, %s', async (_, isGuest) => {
    await openShop({ isGuest });
    server.delay = 400;
    await clickRequired('email');
    await open('blog');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(saved('blog')).toBe('posts(title)');
  });

  it('is saved in its own file when it is made while that file closes', async () => {
    await openShop();
    await rename('email', 'mail');
    await open('blog');
    await wait(50);
    await clickRequired('phone');
    while (page.workspace.activeDiagramId === 'shop') await wait(10);
    expect(saved('shop')).toBe('users(mail phone!) orders(total)');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(uploads('blog')).toEqual([]);
  });

  it('does not reach a table with the same id in the other file', async () => {
    await openShop();
    server.files.blog.entities = [{ ...table('users', 'title'), name: 'posts' }];
    await clickRequired('email');
    await open('blog');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(saved('blog')).toBe('posts(title)');
  });

  it('is refused when a teammate saved its file in the meantime, also while another ERD opens', async () => {
    await openShop();
    Object.assign(server.files.shop, { version: 2, entities: [table('users', 'email', 'added_by_teammate')] });
    server.files.blog.version = 2;
    await clickRequired('email');
    await open('blog');
    await wait(3000);
    expect(uploads('shop')).toEqual([]);
    expect(saved('shop')).toBe('users(email added_by_teammate)');
    expect(saved('blog')).toBe('posts(title)');
  });

  it.each(['/diagrams/blog', '/notes/plan', '/trash'])('is saved when a link opens %s directly', async path => {
    await openShop();
    await clickRequired('email');
    await step(() => page.navigate(path));
    await wait(3000);
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(saved('blog')).toBe('posts(title)');
  });

  it('is saved when the file list opens, and the file that opens next is left alone', async () => {
    await openShop();
    const viewport = { x: 5, y: 5, zoom: 1 };
    page.workspace.viewportRef.current = viewport;
    await clickRequired('email');
    await step(() => { void page.workspace.handleViewChange('erd', true); });
    await wait(1000);
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
    expect(server.saves.map(({ uid, viewport }) => ({ uid, viewport }))).toEqual(server.saves.map(() => ({ uid: 'shop', viewport })));
    await open('blog');
    await wait(3000);
    expect(describeTables(page.tables)).toBe('posts(title)');
    expect(uploads('blog')).toEqual([]);
  });

  it('is saved when the Team is no longer available', async () => {
    await openShop();
    await clickRequired('email');
    await step(() => {
      void page.workspace.flushPendingSaves();
      void page.workspace.refreshTeamScope();
    });
    await wait(3000);
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
  });

  it('keeps its file open when it cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openShop();
    disk.isFull = true;
    await clickRequired('email');
    // The save fails before the page had the time to render the edit.
    await step(() => { void page.workspace.handleDiagramSelect('blog').catch(() => {}); return vi.advanceTimersByTimeAsync(100); });
    expect(page.workspace.activeDiagramId).toBe('shop');
    expect(describeTables(page.tables)).toBe('users(email! phone) orders(total)');
    disk.isFull = false;
    await open('blog');
    await wait(3000);
    expect(page.workspace.activeDiagramId).toBe('blog');
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
  });

  it('keeps its file open when another ERD opens during its save, and that save fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openShop();
    await clickRequired('email');
    disk.isFull = true;
    // The 300 ms are over, but the page did not render the edit yet.
    await step(async () => { await vi.advanceTimersByTimeAsync(300); void page.workspace.handleDiagramSelect('blog').catch(() => {}); });
    await wait(500);
    expect(page.workspace.activeDiagramId).toBe('shop');
    expect(describeTables(page.tables)).toBe('users(email! phone) orders(total)');
  });

  it('is saved at once when the tab is hidden', async () => {
    await openShop();
    await clickRequired('email');
    await step(() => {
      Object.assign(document, { visibilityState: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await wait(150);
    expect(saved('shop')).toBe('users(email! phone) orders(total)');
  });

  it('makes the page warn before it closes, until the edit is saved', async () => {
    await openShop();
    expect(isWarned()).toBe(false);
    await clickRequired('email');
    expect(isWarned()).toBe(true);
    await wait(3000);
    expect(isWarned()).toBe(false);
  });

  it.each(['/notes/plan', '/trash'])('makes the page warn until it is stored in the browser, also after a link opened %s', async path => {
    await openShop();
    disk.delay = 500;
    await clickRequired('email');
    await step(() => page.navigate(path));
    await wait(400);
    expect(disk.drafts.size).toBe(0);
    expect(isWarned()).toBe(true);
    await wait(200);
    expect(disk.drafts.size).toBe(1);
    await wait(500); // the page changes only now
    expect(page.path).toBe(path);
    expect(isWarned()).toBe(false);
  });

  it('goes to the canvas when its editor closes, so that Undo takes it back', async () => {
    await openShop();
    await clickRequired('email');
    await step(() => page.editTable(null));
    expect(describeTables(page.tables)).toBe('users(email! phone) orders(total)');
    await step(() => page.workspace.undo());
    await wait(3000);
    expect(saved('shop')).toBe('users(email phone) orders(total)');
  });

  it('is dropped with its table, which only Undo brings back', async () => {
    await openShop();
    await clickRequired('email');
    await step(() => page.workspace.deleteEntity('users'));
    await wait(3000);
    expect(describeTables(page.tables)).toBe('orders(total)');
    expect(new Set(uploads('shop'))).toEqual(new Set(['orders(total)']));
    await step(() => page.workspace.undo());
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
    expect(page.workspace.canUndo).toBe(false);
  });

  it('still waits 300 ms, so that quick edits are one Undo step', async () => {
    await openShop();
    await clickRequired('email');
    await wait(200);
    await clickRequired('phone');
    await wait(280);
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
    await wait(50);
    expect(describeTables(page.tables)).toBe('users(email! phone!) orders(total)');
    await step(() => page.workspace.undo());
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
  });
});

describe('BUG-176 a table name that is taken while an edit with it waits', () => {
  const relation = { id: 'r1', source_entity_id: 'users', source_column_id: 'phone', target_entity_id: 'orders', target_column_id: 'total' };
  /** `users` becomes `people` with a Required `email`. Before that is sent, `orders` gets the same name. */
  async function waitWithTakenName(isGuest: boolean) {
    await openShop({ isGuest }, [relation]);
    const [users, orders] = page.tables;
    const columns = users.columns.map(column => column.id === 'email' ? { ...column, is_nullable: false } : column);
    await step(() => page.editor.syncWithParent({ ...users, name: 'people', columns }, true));
    await step(() => page.workspace.handleEntityUpdate({ ...orders, name: 'People' }));
  }
  const leave: Record<string, () => unknown> = {
    '/diagrams/blog': () => page.workspace.handleDiagramSelect('blog'),
    '/notes/plan': () => page.workspace.handleNoteSelect('plan'),
    '/': () => page.workspace.handleViewChange('dashboard' as never),
  };
  const cases = Object.keys(leave).flatMap(path => ['a click', 'a link'].flatMap(by => [[path, by, 'signed in'], [path, by, 'as a guest']]));
  it.each(cases)('keeps the old name and saves the other edits when %s opens with %s, %s', async (path, by, who) => {
    await waitWithTakenName(who === 'as a guest');
    await step(() => { void (by === 'a link' ? page.navigate(path) : leave[path]()); });
    await wait(3000);
    expect(page.path).toBe(path);
    expect(saved('shop')).toBe('users(email! phone) People(total)');
    expect(saved('blog')).toBe('posts(title)');
    for (const { entities, relationships } of server.saves.filter(({ uid }) => uid === 'shop'))
      expect([new Set(entities.map(({ name }) => name.toLowerCase())).size, relationships.length]).toEqual([2, 1]);
    expect(told.mock.calls).toEqual([['Duplicate Table Name', { description: 'A table with the name "people" already exists.' }]]);
  });
});

it('BUG-183 never saves a file that is still loading as an empty canvas', async () => {
  await openShop();
  await open('blog');
  await wait(50);
  expect(page.workspace.isERDItemLoading).toBe(true);
  await step(() => { void page.workspace.saveDiagram([], [], { x: 0, y: 0, zoom: 1 }); });
  await wait(3000);
  expect(describeTables(page.tables)).toBe('posts(title)');
  expect(saved('blog')).toBe('posts(title)');
});
