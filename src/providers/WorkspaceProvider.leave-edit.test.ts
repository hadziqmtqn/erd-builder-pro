import { describe, expect, it } from 'vitest';
import { disk, server, describeTables, page, wait, step, root, openShop, clickRequired, rename, open, saved, uploads } from './workspace-test-page';

describe('BUG-199 an edit that waits for the auto-save', () => {
  describe.each([['signed in', false], ['as a guest', true]] as const)('%s', (_, isGuest) => {
    it.each(['/diagrams/blog', '/notes/plan', '/trash', '/'].flatMap(path => [[path, 'alone'], [path, 'with a click that waits in the table editor']]))('is saved when the route changes to %s, %s', async (path, edit) => {
      await openShop({ isGuest });
      await rename('email', 'mail');
      await wait(50);
      if (edit !== 'alone') await clickRequired('phone');
      await wait(50);
      await step(() => page.navigate(path));
      await wait(4000);
      expect(saved('shop')).toBe(`users(mail phone${edit === 'alone' ? '' : '!'}) orders(total)`);
      expect(saved('blog')).toBe('posts(title)');
      expect(uploads('blog')).toEqual([]);
    });
    it('is saved when the file list opens, and the file that opens next is left alone', async () => {
      await openShop({ isGuest });
      await rename('email', 'mail');
      await step(() => { void page.workspace.handleViewChange('erd', true); });
      await wait(1000);
      expect(saved('shop')).toBe('users(mail phone) orders(total)');
      await open('blog');
      await wait(3000);
      expect(describeTables(page.tables)).toBe('posts(title)');
      expect(uploads('blog')).toEqual([]);
    });
  });
  it.each([['is stored when its split-view pane closes', 'u1', 1], ['is not left for the next user after signing out', null, 0]])('%s', async (_, id, drafts) => {
    await openShop();
    await rename('email', 'mail');
    server.auth = { ...server.auth, user: { id } };
    await step(() => root.unmount());
    await wait(1000);
    expect(disk.drafts.size).toBe(drafts);
  });
});

describe('BUG-188 text that is still being typed in the table editor', () => {
  const type = (id: string, name: string) => step(() => {
    const { editingEntity, typeText } = page.editor;
    typeText({ ...editingEntity!, columns: editingEntity!.columns.map(column => column.id === id ? { ...column, name } : column) });
  });
  const cases = ['signed in', 'as a guest'].flatMap(who => ['/diagrams/blog', '/notes/plan', '/trash', '/']
    .flatMap(path => ['alone', 'after an edit', 'after an edit and a click'].map(before => [path, before, who])));

  it.each(cases)('is saved with what came before it when the route changes to %s, %s, %s', async (path, before, who) => {
    await openShop({ isGuest: who === 'as a guest' });
    if (before !== 'alone') await rename('email', 'mail');
    if (before === 'after an edit and a click') await clickRequired('phone');
    await type('phone', 'mobile');
    await wait(50);
    await step(() => page.navigate(path));
    await wait(4000);
    expect(saved('shop')).toBe(`users(${before === 'alone' ? 'email' : 'mail'} mobile${before === 'after an edit and a click' ? '!' : ''}) orders(total)`);
    expect(saved('blog')).toBe('posts(title)');
    expect(uploads('blog')).toEqual([]);
  });

  it('is one step for Undo, however many keys were pressed', async () => {
    await openShop();
    for (const name of ['m', 'mo', 'mob']) await type('phone', name);
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
    await step(() => page.editTable(null));
    expect(describeTables(page.tables)).toBe('users(email mob) orders(total)');
    await step(() => page.workspace.undo());
    expect(describeTables(page.tables)).toBe('users(email phone) orders(total)');
    expect(page.workspace.canUndo).toBe(false);
  });
});
