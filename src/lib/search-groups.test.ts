import { describe, expect, it } from 'vitest';
import { Folder } from 'lucide-react';
import { searchGroups, type SearchFile, type SearchItem, type SearchSources } from './search-groups';

const item = (name: string, words?: string): SearchItem => ({ key: name, name, words, icon: Folder, detail: '', open: () => {} });
const file = (name: string, type: SearchFile['type'] = 'notes', isOpen = false): SearchFile => ({ ...item(name), type, isOpen });
const sources = (parts: Partial<SearchSources> = {}): SearchSources => ({ files: [], tables: [], tablesTitle: 'Tables in Shop', projects: [], settings: [], create: [], ...parts });
const create = [item('New ERD', 'create diagram database'), item('New note', 'create document'), item('New flowchart', 'create'), item('New drawing', 'create sketch')];
const show = (...args: Parameters<typeof searchGroups>) => searchGroups(...args).map(({ title, items }) => [title, ...items.map(({ name }) => name)]);

describe('searchGroups (ERD-014.14)', () => {
  it('starts with the six latest files that are not open, then New ERD and New note', () => {
    const files = [file('Open', 'erd', true), ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(name => file(name))];
    expect(show('', 'all', sources({ files, create, tables: [item('users')], projects: [item('Shop')] })))
      .toEqual([['Recent', 'a', 'b', 'c', 'd', 'e', 'f'], ['Create', 'New ERD', 'New note']]);
  });

  it('keeps the order files, tables, projects, settings, create', () => {
    const all = { files: [file('Notes of May')], tables: [item('notes')], projects: [item('Notes')], settings: [item("What's New")], create };
    expect(show('n', 'all', sources(all))).toEqual([['Files', 'Notes of May'], ['Tables in Shop', 'notes'], ['Projects', 'Notes'], ['Settings', "What's New"], ['Create', 'New ERD', 'New note', 'New flowchart', 'New drawing']]);
  });

  it('finds an open file too, and puts the best place in the name first', () => {
    const files = [file('reorder'), file('Big order'), file('Orders', 'erd', true), file('order_items')];
    expect(show('order', 'all', sources({ files }))).toEqual([['Files', 'Orders', 'order_items', 'Big order', 'reorder']]);
  });

  it('finds another word for the same thing from its second letter, after the names', () => {
    const settings = [item('Keymap', 'shortcuts keyboard'), item('Account', 'profile photo password'), item('System Prompts', 'assistant')];
    expect(show('p', 'all', sources({ settings }))).toEqual([['Settings', 'System Prompts', 'Keymap']]);
    expect(show('pr', 'all', sources({ settings }))).toEqual([['Settings', 'System Prompts', 'Account']]);
    expect(show('hort', 'all', sources({ settings }))).toEqual([]);
  });

  it('shows at most six files, five tables and four pages of Settings', () => {
    const many = Array.from({ length: 9 }, (_, i) => `a${i}`);
    const groups = searchGroups('a', 'all', sources({ files: many.map(name => file(name)), tables: many.map(name => item(name)), settings: many.map(name => item(name)) }));
    expect(groups.map(({ items }) => items.length)).toEqual([6, 5, 4]);
  });

  it('shows only the picked type: the latest eight, or what fits', () => {
    const files = [file('Order ERD', 'erd'), ...Array.from({ length: 9 }, (_, i) => file(`Order ${i}`)), file('Open order', 'notes', true)];
    const all = sources({ files, create, tables: [item('orders')], projects: [item('Orders')] });
    expect(searchGroups('', 'notes', all)).toMatchObject([{ title: 'Recent', items: { length: 8 } }]);
    expect(searchGroups('order', 'notes', all)).toMatchObject([{ title: 'Files', items: { length: 10 } }]);
    expect(show('', 'workspace', all)).toEqual([['Projects', 'Orders']]);
    expect(show('order', 'workspace', all)).toEqual([['Projects', 'Orders']]);
  });
});
