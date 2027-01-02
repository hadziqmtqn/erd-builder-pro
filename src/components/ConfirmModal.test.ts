import { afterEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { AlertDialogAction, AlertDialogCancel } from '@/components/ui/alert-dialog';
import { Alert } from '@/components/ui/alert';
import { elements, run, step, text } from '@/lib/testing-react';
import ConfirmModal from './ConfirmModal';
import { DeleteForeverDialog, MoveProjectToTrashDialog } from './modals/TrashDialogs';

type Props = Parameters<typeof ConfirmModal>[0];
async function open(props: Partial<Props>) {
  const onCancel = vi.fn();
  const { result } = await run(() => elements(ConfirmModal({ isOpen: true, title: 'Delete Shop forever?', message: 'Gone.', onConfirm: () => {}, onCancel, ...props })));
  const find = (type: unknown) => result.current.filter(element => element.type === type);
  const button = () => find(AlertDialogAction).at(-1)!.props;
  return {
    onCancel, button, label: () => text(button().children), alert: () => find(Alert)[0], cancel: () => find(AlertDialogCancel)[0].props,
    press: () => step(() => button().onClick()), type: (value: string) => step(() => result.current.find(element => element.props.autoComplete === 'off')!.props.onChange({ target: { value } })),
    close: () => step(() => result.current[0].props.onOpenChange(false)),
  };
}
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('ERD-014.2 the question before something that cannot be taken back', () => {
  it('is busy until the answer is there, and cannot be closed meanwhile', async () => {
    let finish!: (isDone: boolean) => void;
    const dialog = await open({ onConfirm: () => new Promise(resolve => { finish = resolve; }), runningText: 'Deleting…' });
    await dialog.press();
    expect([dialog.label(), dialog.button().disabled, dialog.cancel().disabled]).toEqual(['Deleting…', true, true]);
    await dialog.close();
    expect(dialog.onCancel).not.toHaveBeenCalled();
    await step(() => finish(true));
    expect(dialog.button().disabled).toBe(false);
  });

  it.each([
    ['false', async () => false, 'The server did not answer. Try again.'],
    ['an error', async () => { throw new Error('secret detail'); }, 'The server did not answer. Try again.'],
    ['a reason', async () => 'Only its owner can delete it.', 'Only its owner can delete it.'],
  ])('stays open and can be tried again after %s', async (_answer, onConfirm, reason) => {
    const dialog = await open({ onConfirm });
    await dialog.press();
    expect(text(elements(dialog.alert()).map(element => element.props.children))).toContain(reason);
    expect(dialog.label()).toBe('Try again');
  });

  it('waits for the word, exactly', async () => {
    const onConfirm = vi.fn();
    const dialog = await open({ onConfirm, confirmWord: 'produk' });
    await dialog.press();
    await dialog.type('Produk');
    await dialog.press();
    expect(onConfirm).not.toHaveBeenCalled();
    await dialog.type(' produk ');
    await dialog.press();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('ERD-014.2 Trash dialogs', () => {
  const project = { id: 7, name: 'Billing', files_count: 3, team_id: 2 };

  it('says what moves with a Project and who notices, and never "workspace" (BUG-139)', () => {
    const { props } = MoveProjectToTrashDialog({ project, onMove: vi.fn(), onClose: vi.fn() });
    expect(props.title).toBe('Move Billing to Trash?');
    expect(props.message).toBe('Its 3 files move with it. Your team cannot open them until you restore the project from Trash.');
  });

  it('closes and tells only when the Project really moved', async () => {
    const onClose = vi.fn();
    const onMove = vi.fn(async (): Promise<true | string> => 'This Project has files created by others.');
    const { props } = MoveProjectToTrashDialog({ project, onMove, onClose });
    expect(await props.onConfirm()).toBe('This Project has files created by others.');
    expect([onClose.mock.calls.length, toast.success.mock.calls.length]).toEqual([0, 0]);
    onMove.mockResolvedValue(true);
    await props.onConfirm();
    expect(onMove).toHaveBeenLastCalledWith(7);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(text(toast.success.mock.calls[0][0])).toBe('Billing moved to Trash');
  });

  it.each([[false, 'this server'], [true, 'this browser']])('names what is deleted forever, as a guest: %s', (isGuest, where) => {
    const dialog = (item: { type: string; name?: string }) => DeleteForeverDialog({ item, isOpen: true, isGuest, onDelete: vi.fn(), onClose: vi.fn() }).props;
    expect(dialog({ type: 'notes', name: 'Plan' })).toMatchObject({ title: 'Delete Plan forever?', message: `It is removed from ${where} and cannot be restored.` });
    expect(dialog({ type: 'project', name: 'Billing' }).message).toBe(`The project and every note, ERD, drawing and flowchart in it are removed from ${where} and cannot be restored.`);
    expect(dialog({ type: 'erd' }).title).toBe('Delete this ERD forever?');
  });
});
