import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it } from 'vitest';
import { useWaitingTableEdit } from './useWaitingTableEdit';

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
