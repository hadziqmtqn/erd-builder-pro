import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@xyflow/react', async original => ({ ...await original<typeof import('@xyflow/react')>(), useReactFlow: () => ({ getNodes: () => [] }) }));

import { elements, run, step } from '@/lib/testing-react';
import type { Column, Entity } from '@/types';
import PropertiesPanel from './PropertiesPanel';

const column = (id: string, sort_order: number): Column => ({ id, name: id, type: 'INT', is_pk: false, is_nullable: false, sort_order });
const users: Entity = { id: 'users', name: 'users', x: 0, y: 0, color: '#000', columns: [column('id', 0), column('email', 1)], constraints: [], indexes: [] };
afterEach(() => vi.unstubAllGlobals());

it('opens a column from its handle with the keyboard after a drag, but not with the click that ends the drag (ERD-014.3)', async () => {
  const page = await run(() => PropertiesPanel({ selectedEntity: users, onUpdateEntity: () => {}, onDeleteEntity: () => {} }));
  const row = () => elements(elements(page.result.current).find(element => element.props['data-column-id'] === 'id'));
  const handle = () => row().find(element => element.props.onPointerCancel)!.props;
  // An open column has no handle.
  const isOpen = () => !row().some(element => element.props.onPointerCancel);
  const order = () => elements(page.result.current).map(element => element.props['data-column-id']).filter(Boolean);
  const pointer = { button: 0, pointerId: 1, clientX: 0, clientY: 0, preventDefault() {}, currentTarget: { setPointerCapture() {} } } as any;
  const click = (detail: number) => step(() => handle().onClick({ detail }));
  const email = { dataset: { columnId: 'email' }, getBoundingClientRect: () => ({ top: -20, height: 20 }) };
  Object.assign(document, { elementFromPoint: () => ({ closest: () => email }) });

  await step(() => handle().onPointerDown(pointer));
  await step(() => handle().onPointerMove(pointer));
  await step(() => handle().onPointerUp(pointer));
  await click(1);
  expect(order()).toEqual(['email', 'id']);
  expect(isOpen()).toBe(false);

  await click(0);
  expect(isOpen()).toBe(true);
  await page.unmount();
});
