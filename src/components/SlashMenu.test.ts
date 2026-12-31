import { describe, expect, it } from 'vitest';
import { MAIN_ITEMS, type SlashMenuItem } from './SlashMenu';

const titles = (items: SlashMenuItem[]): string[] =>
  items.flatMap(item => [item.title, ...(item.children ? titles(item.children) : [])]);

describe('BUG-161 Notes slash menu', () => {
  it('does not offer Undo or Redo, since the editor keyboard shortcuts handle them', () => {
    expect(titles(MAIN_ITEMS)).not.toContain('Undo');
    expect(titles(MAIN_ITEMS)).not.toContain('Redo');
    expect(MAIN_ITEMS.some(item => item.category === 'History')).toBe(false);
  });

  it('deletes the typed slash command before every table action runs', () => {
    const tableActions = MAIN_ITEMS.find(item => item.title === 'Table Actions');
    expect(tableActions?.children?.map(item => item.title)).toEqual([
      'Insert Table',
      'Add Column',
      'Delete Column',
      'Add Row',
      'Delete Row',
      'Delete Table',
    ]);

    const commands: Record<string, string> = {
      'Insert Table': 'insertTable',
      'Add Column': 'addColumnAfter',
      'Delete Column': 'deleteColumn',
      'Add Row': 'addRowAfter',
      'Delete Row': 'deleteRow',
      'Delete Table': 'deleteTable',
    };

    for (const item of tableActions?.children ?? []) {
      const calls: string[] = [];
      let deletedRange: { from: number; to: number } | undefined;
      const chain: Record<string, (...args: any[]) => unknown> = {};
      for (const method of ['focus', 'deleteRange', ...Object.values(commands)]) {
        chain[method] = (...args: any[]) => {
          calls.push(method);
          if (method === 'deleteRange') deletedRange = args[0];
          return chain;
        };
      }
      chain.run = () => {
        calls.push('run');
        return true;
      };
      const editor = { chain: () => chain };
      const range = { from: 4, to: 8 };

      item.command?.(editor, range);

      expect(calls.slice(0, 4)).toEqual(['focus', 'deleteRange', commands[item.title], 'run']);
      expect(deletedRange).toBe(range);
    }
  });
});