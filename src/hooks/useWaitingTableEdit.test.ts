import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { sendWaitingEdit, useWaitingTableEdit, type WaitingEditRef } from './useWaitingTableEdit';

const log: string[] = [];
beforeEach(() => { log.length = 0; });

function renderHook(flushAutoSave: () => void = () => {}) {
  let hook!: ReturnType<typeof useWaitingTableEdit>;
  renderToStaticMarkup(createElement(() => {
    hook = useWaitingTableEdit({
      activeDiagramId: 'shop', view: 'erd', handleEntityUpdate: async () => {},
      flushAutoSave: async () => { log.push('auto-save'); flushAutoSave(); },
      syncDrafts: async () => { log.push('upload'); },
    });
    return null;
  }));
  /** An edit that waits in the table editor. */
  const edit = (result?: boolean) => {
    hook.waitingTableEditRef.current = async () => {
      hook.waitingTableEditRef.current = null;
      log.push('edit');
      return result;
    };
  };
  return { edit, flush: () => hook.flushPendingSaves() };
}

it('BUG-183 saves and uploads each edit that waits before the file is left, also one that is made in the meantime', async () => {
  const { edit, flush } = renderHook(() => { if (log.length === 3) edit(); });
  edit();
  await flush();
  expect(log).toEqual(['edit', 'upload', 'auto-save', 'edit', 'upload', 'auto-save']);
});

it('BUG-183 does not leave the file when the edit cannot be saved', async () => {
  const { edit, flush } = renderHook();
  edit(false);
  await expect(flush()).rejects.toThrow('Could not save the diagram.');
  expect(log).toEqual(['edit']);
});

it('BUG-183 saves other edits at once while no edit waits, because a lost Team closes its file without waiting', () => {
  const { flush } = renderHook();
  void flush();
  expect(log).toEqual(['auto-save']);
});

describe('ERD-014.18 what waits is saved before linking starts', () => {
  const here = () => true;

  it('waits for the save, and for what was typed during it', async () => {
    const order: string[] = [];
    const ref: WaitingEditRef = { current: null };
    const edit = (name: string, next: WaitingEditRef['current']) => async () => { ref.current = null; await Promise.resolve(); order.push(name); ref.current = next; };
    ref.current = edit('first', edit('second', null));
    expect(await sendWaitingEdit(ref, here)).toBe(true);
    expect(order).toEqual(['first', 'second']);
  });

  it('says no when the save failed, or when the file or the pane was left meanwhile', async () => {
    const waiting = (saved: boolean | void): WaitingEditRef => { const ref: WaitingEditRef = { current: async () => { ref.current = null; return saved; } }; return ref; };
    expect(await sendWaitingEdit(waiting(false), here)).toBe(false);
    expect(await sendWaitingEdit(waiting(undefined), () => false)).toBe(false);
    expect(await sendWaitingEdit(waiting(undefined), here)).toBe(true);
  });
});
