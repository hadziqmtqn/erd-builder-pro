import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AlertDialogAction, AlertDialogTitle } from '@/components/ui/alert-dialog';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useCallback: (fn: unknown) => fn }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn() } }));

import { useTrashHandlers } from '@/hooks/useTrashHandlers';
import { MoveToTrashAlert } from './MoveToTrashAlert';

function text(node: ReactNode): string {
  let found = '';
  Children.forEach(node, child => {
    if (typeof child === 'string' || typeof child === 'number') found += child;
    else if (isValidElement<{ children?: ReactNode }>(child)) found += text(child.props.children);
  });
  return found.replace(/\s+/g, ' ');
}

function find(node: ReactNode, type: unknown): ReactElement<any> | undefined {
  let match: ReactElement<any> | undefined;
  Children.forEach(node, child => {
    if (!match && isValidElement<{ children?: ReactNode }>(child)) match = child.type === type ? child : find(child.props.children, type);
  });
  return match;
}

const base = { isOpen: true, onOpenChange: vi.fn() };

describe('BUG-139 deleting a Project', () => {
  it('names the Project, not a workspace, when moving it to the Trash', async () => {
    const deleteProject = vi.fn();
    const dialog = await MoveToTrashAlert({ ...base, view: 'project', activeDocument: { id: 7, name: 'Billing' }, deleteProject });

    expect(text(find(dialog, AlertDialogTitle))).toBe('Delete Project?');
    expect(text(dialog)).toContain('This will move the Project Billing and all its contents to trash.');
    expect(text(dialog)).not.toMatch(/workspace/i);

    await find(dialog, AlertDialogAction)?.props.onClick();
    expect(deleteProject).toHaveBeenCalledWith(7);
  });

  it('names the Project when deleting it permanently from the Trash', async () => {
    const setItemToDelete = vi.fn();
    useTrashHandlers({ setItemToDelete, setIsPermanentDeleteConfirmOpen: vi.fn(), trashData: { projects: [] } } as any)
      .handleTrashProjectPermanentDelete({ id: 7, name: 'Billing', user_id: 'creator-1' });
    const [item] = setItemToDelete.mock.calls[0];
    expect(item).toEqual({ id: 7, name: 'Billing', type: 'project' });

    const dialog = await MoveToTrashAlert({ ...base, mode: 'permanent-delete', itemType: item.type, activeDocument: item });
    expect(text(dialog)).toContain('Deleting the Project Billing will also permanently delete all notes, diagrams, drawings, and flowcharts inside it.');
    expect(text(dialog)).not.toMatch(/workspace/i);
  });

  it('leaves the dialogs of single files as they were', async () => {
    const move = await MoveToTrashAlert({ ...base, view: 'notes', activeDocument: { uid: 'n1', title: 'Spec' } });
    expect(text(move)).toContain('Are you sure you want to move Spec to trash?');
    const purge = await MoveToTrashAlert({ ...base, mode: 'permanent-delete', itemType: 'notes', activeDocument: { id: 1, uid: 'n1', type: 'notes' } });
    expect(text(purge)).toContain('This will permanently delete the note from our servers.');
  });

  it('says that a Guest file is deleted from the browser (ERD-012.1)', async () => {
    const purge = await MoveToTrashAlert({ ...base, mode: 'permanent-delete', itemType: 'notes', storedIn: 'this browser', activeDocument: { id: 1, uid: 'n1', type: 'notes' } });
    expect(text(purge)).toContain('This will permanently delete the note from this browser.');
  });
});
