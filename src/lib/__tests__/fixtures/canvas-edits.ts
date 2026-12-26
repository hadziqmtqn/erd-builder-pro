import type { Edge, Node } from '@xyflow/react';
import { expect } from 'vitest';
import type { Entity } from '@/types';
import { syncDBMLWithCanvas } from '../../dbml-canvas-sync';
import { dbmlToERD } from '../../dbml-converter';

export interface Canvas { nodes: Node<Entity>[]; edges: Edge[] }

export const tableOf = (canvas: Canvas, name: string) => canvas.nodes.find(node => node.data.name === name)!;
export const columnOf = (canvas: Canvas, table: string, name: string) => tableOf(canvas, table).data.columns.find(item => item.name === name)!;
export const newColumn = (name: string, type = 'INT') => ({ id: `new-${name}`, name, type, is_pk: false, is_nullable: true });

export function addTable(canvas: Canvas, name: string, columns = [{ ...newColumn('id'), is_pk: true, is_nullable: false }]) {
  canvas.nodes.push({ id: name, type: 'entity', position: { x: 0, y: 0 }, data: { id: name, name, x: 0, y: 0, color: '#000', columns } } as Node<Entity>);
}

export function removeTable(canvas: Canvas, name: string) {
  const { id } = tableOf(canvas, name);
  canvas.nodes = canvas.nodes.filter(node => node.id !== id);
  canvas.edges = canvas.edges.filter(edge => edge.source !== id && edge.target !== id);
}

/** The text after a change on the canvas that shows `text`. */
export function edit(text: string, change: (canvas: Canvas) => void): string {
  const canvas: Canvas = dbmlToERD(text);
  change(canvas);
  const next = syncDBMLWithCanvas(text, canvas.nodes, canvas.edges);
  // Text that has just been written describes the canvas, so the next save leaves it alone.
  expect(syncDBMLWithCanvas(next, canvas.nodes, canvas.edges)).toBe(next);
  return next;
}

/** `text` with these parts replaced. Each one has to be in it exactly once. */
export function replaced(text: string, ...parts: [string, string][]): string {
  return parts.reduce((result, [from, to]) => {
    expect(result.split(from), from).toHaveLength(2);
    return result.replace(from, () => to);
  }, text);
}

/** DBML as a user writes it, with comments at every place. */
export const sales = `// Sales schema, written by hand
Project shop {
  database_type: 'PostgreSQL'
}

Enum orders_status {
  open [note: 'not paid']  // not paid yet
  paid
}

/*
  People
*/
Table users as U [headercolor: #3498db] { // everyone
  id int [pk, increment]   // never reused

  // login data
  email varchar(120) [unique, default: 'a // b {']
}

// One row per checkout
Table orders {
  id int [pk]
  user_id int [ref: > U.id] // the buyer
  status orders_status
  created_at timestamp [not null, default: \`now()\`]

  Indexes {
    // reports
    (user_id, status) [name: "by_user"] // slow without it
  }
}

Table order_tags {
  order_id int [pk]
  tag varchar(20) [pk]
}

// relations
Ref order_tag: order_tags.order_id > orders.id [delete: cascade] // tags go with the order

TableGroup sales {
  U
  // the money
  orders // main table
  order_tags
}

Enum unused_kind {
  a
  b
}
// the end
`;
