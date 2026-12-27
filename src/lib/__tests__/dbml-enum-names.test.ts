import { beforeAll, describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { dbmlToERD, erdToDBML } from '@/lib/dbml-converter';
import { loadDbmlCore } from '@/lib/dbml-core';
import { edit, removeTable, replaced } from './fixtures/canvas-edits';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const table = (name: string, column: string, values: string, enumName?: string) => ({
  id: name,
  type: 'entity',
  position: { x: 0, y: 0 },
  data: { id: name, name, x: 0, y: 0, color: '#000', columns: [{ id: `${name}.${column}`, name: column, type: 'ENUM', is_pk: false, is_nullable: false, enum_name: enumName, enum_values: values }] },
}) as Node<Entity>;

const enumsIn = ({ nodes }: { nodes: Node<Entity>[]; edges: Edge[] }) =>
  nodes.flatMap(({ data }) => data.columns.map(column => `${data.name}.${column.name}: ${column.enum_name} [${column.enum_values}]`));

/** Both columns ask for the enum name order_item_status. */
const orders = `Table order {
  item_status order_item_status [not null]
}

// one row per product
Table order_item {
  status order_item_status_2 [not null] // set by the shop
}

Enum order_item_status {
  open
  done
}

Enum order_item_status_2 {
  sent // by post
  returned
}
`;

describe('Two enums that get the same name (BUG-177)', () => {
  it('reads the DBML that the canvas writes for them', () => {
    const dbml = erdToDBML([table('order', 'item_status', 'open, done'), table('order_item', 'status', 'sent, returned')], []);

    expect(enumsIn(dbmlToERD(dbml))).toEqual(['order.item_status: order_item_status [open, done]', 'order_item.status: order_item_status_2 [sent, returned]']);
  });

  it('reads the DBML of only the second table', () => {
    const dbml = erdToDBML([table('order_item', 'status', 'sent, returned', 'order_item_status_2')], []);

    expect(enumsIn(dbmlToERD(dbml))).toEqual(['order_item.status: order_item_status_2 [sent, returned]']);
  });

  it('gives the second enum its own name in the DBML text when the first table is deleted, and keeps the comments', () => {
    expect(edit(orders, canvas => removeTable(canvas, 'order'))).toBe(replaced(orders,
      ['Table order {\n  item_status order_item_status [not null]\n}\n\n', ''],
      ['Enum order_item_status {\n  open\n  done\n}\n\n', ''],
      ['status order_item_status_2 [not null]', 'status order_item_status [not null]'],
      ['Enum order_item_status_2 {', 'Enum order_item_status {']));
  });

  it.each(['status', 'order_item_status_', 'order_item_status2', 'order_item_status_x', 'order_item_status_2_b', 'item_status_2'])('still refuses the name %s', name => {
    expect(() => dbmlToERD(orders.replaceAll('order_item_status_2', name))).toThrow(`Enum type "${name}" in "order_item.status" must be named "order_item_status"`);
  });
});
