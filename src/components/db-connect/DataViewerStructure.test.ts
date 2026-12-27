import { isValidElement } from 'react';
import { describe, expect, it } from 'vitest';
import { DataViewerStructure } from './DataViewerStructure';

/** The keys of every list of elements in the tree that the component returns. */
function listKeys(node: any): string[][] {
  if (Array.isArray(node)) {
    const keys = node.filter(item => isValidElement(item) && item.key !== null).map(item => String(item.key));
    return [keys, ...node.flatMap(listKeys)];
  }
  return isValidElement(node) ? listKeys((node.props as any).children) : [];
}

describe('BUG-187 relations of the Structure tab', () => {
  it('gives every row of a foreign key over several columns its own key', () => {
    const noop = () => {};
    const key = { constraint_name: 'lines_order', ref_table: 'orders', on_delete: 'CASCADE', on_update: 'NO ACTION' };
    const table = { table_name: 'order_lines', columns: [], foreign_keys: [{ ...key, column: 'shop', ref_column: 'shop' }, { ...key, column: 'no', ref_column: 'no' }] };
    const keys = listKeys(DataViewerStructure({ table, onEditTable: noop, onSelectColumn: noop, onSelectIndex: noop, onSelectCheck: noop }));
    expect(keys.filter(list => list.some(item => item.startsWith('lines_order')))).toEqual([['lines_order-shop-orders', 'lines_order-no-orders']]);
  });
});
