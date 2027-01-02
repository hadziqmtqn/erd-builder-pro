import { beforeAll, describe, expect, it } from 'vitest';
import { loadDbmlCore } from './dbml-core';
import { erdToDBML, dbmlToERD } from './dbml-converter';
import { syncDBMLWithCanvas } from './dbml-canvas-sync';
import { addIdColumn, applyLink, planLink, previewLink, tidyColumnName } from './link-tables';
import { firstStepText, nameStepText, refusedTableText, secondStepText, type LinkText } from './link-tables-text';
import { generateAllTablesCode } from './sql-generator-all';
import { parseSQLToERD } from './sqlParser';

const SHOP = `
  CREATE TABLE users (id CHAR(36) PRIMARY KEY, email VARCHAR(160));
  CREATE TABLE orders (id BIGINT PRIMARY KEY, user_id CHAR(36), number VARCHAR(30), FOREIGN KEY (user_id) REFERENCES users (id));
  CREATE TABLE payments (id BIGINT PRIMARY KEY, order_id BIGINT NOT NULL, amount DECIMAL(12,2));
  CREATE TABLE kelas (id INT PRIMARY KEY, title VARCHAR(160));
  CREATE TABLE categories (id INT PRIMARY KEY, name VARCHAR(80));
  CREATE TABLE imports (file_name VARCHAR(160), row_count INT);
  CREATE TABLE negara (kode CHAR(2) PRIMARY KEY);
  CREATE TABLE enrollments (user_id CHAR(36), kelas_id INT, joined_at TIMESTAMP, PRIMARY KEY (user_id, kelas_id));`;
const open = (sql = SHOP) => {
  const canvas = parseSQLToERD(sql);
  const id = (name: string) => canvas.nodes.find(node => node.data.name === name)!.id;
  return { canvas, id, plan: (parent: string, child: string) => planLink(canvas, id(parent), id(child)) };
};
const columns = (nodes: ReturnType<typeof open>['canvas']['nodes'], name: string) => nodes.find(node => node.data.name === name)!.data.columns;
const words = ({ title, table, parts }: LinkText) => [`${title}${table ? ` ${table}` : ''}`, parts.map(part => typeof part === 'string' ? part : 'table' in part ? part.table : part.column).join('')];

beforeAll(loadDbmlCore);

describe('ERD-014.18 what the second click does', () => {
  it('adds an optional column with the type of the key, after the other keys', () => {
    const { canvas, plan } = open();
    const next = applyLink(canvas, plan('kelas', 'orders')!, 'new');
    expect(columns(next.nodes, 'orders').map(({ name, sort_order }) => [name, sort_order])).toEqual([['id', 0], ['user_id', 1], ['kelas_id', 2], ['number', 3]]);
    expect(columns(next.nodes, 'orders')[2]).toMatchObject({ id: 'new', type: 'INT', is_pk: false, is_nullable: true, _is_fk: true });
    const edge = next.edges.find(({ id }) => id === next.edgeId)!;
    expect(edge).toMatchObject({ label: '1:N', data: { constraint_name: 'fk_orders_kelas_id' } });
    expect(edge.sourceHandle).toMatch(/^col-new-source/);
    expect(columns(canvas.nodes, 'orders')).toHaveLength(3);
  });

  it('copies the length of the key and names the column after its key', () => {
    const { canvas, plan } = open();
    const next = applyLink(canvas, plan('negara', 'users')!, 'new');
    expect(columns(next.nodes, 'users')[1]).toMatchObject({ name: 'negara_kode', type: 'CHAR', max_length: 2 });
    expect(open('CREATE TABLE customers (customer_id INT PRIMARY KEY); CREATE TABLE orders (id INT PRIMARY KEY);').plan('customers', 'orders')!.name).toBe('customer_id');
  });

  it('does not copy a type that counts by itself', () => {
    const { canvas, plan, id } = open();
    canvas.nodes.find(node => node.id === id('kelas'))!.data.columns[0].type = 'BIGSERIAL';
    expect(columns(applyLink(canvas, plan('kelas', 'orders')!, 'new').nodes, 'orders')[2].type).toBe('BIGINT');
  });

  it('links a column that is there, also with the plural name, and leaves Required as it is', () => {
    const { canvas, plan } = open();
    const next = applyLink(canvas, plan('orders', 'payments')!, 'unused');
    expect(plan('orders', 'payments')).toMatchObject({ kind: 'use', column: { name: 'order_id' } });
    expect(columns(next.nodes, 'payments')).toHaveLength(3);
    expect(columns(next.nodes, 'payments')[1]).toMatchObject({ is_nullable: false, _is_fk: true });
    expect(open('CREATE TABLE orders (id INT PRIMARY KEY); CREATE TABLE payments (id INT PRIMARY KEY, Orders_ID INT);').plan('orders', 'payments')).toMatchObject({ kind: 'use', column: { name: 'orders_id' } });
  });

  it('makes the one to many of a dragged line, also of a column that is unique or the only key', () => {
    const { canvas, plan } = open('CREATE TABLE users (id INT PRIMARY KEY); CREATE TABLE profiles (user_id INT PRIMARY KEY); CREATE TABLE cards (id INT PRIMARY KEY, user_id INT UNIQUE);');
    for (const child of ['profiles', 'cards']) expect(applyLink(canvas, plan('users', child)!, 'x').edges.at(-1)!.label).toBe('1:N');
  });

  it('asks for a name when the column already holds a link or has another type', () => {
    expect(open().plan('users', 'orders')).toMatchObject({ kind: 'ask', why: 'linked', linkedTo: 'users' });
    const other = open(`CREATE TABLE users (id INT PRIMARY KEY); CREATE TABLE staff (id INT PRIMARY KEY);
      CREATE TABLE orders (id INT PRIMARY KEY, user_id INT, staff_id DATE, FOREIGN KEY (user_id) REFERENCES staff (id));`);
    expect(other.plan('users', 'orders')).toMatchObject({ kind: 'ask', why: 'other', linkedTo: 'staff' });
    expect(other.plan('staff', 'orders')).toMatchObject({ kind: 'ask', why: 'type' });
  });

  it('asks for a name when two keys are already linked the other way round', () => {
    const { plan } = open('CREATE TABLE a (b_id INT PRIMARY KEY); CREATE TABLE b (b_id INT PRIMARY KEY, FOREIGN KEY (b_id) REFERENCES a (b_id));');
    expect(plan('b', 'a')).toMatchObject({ kind: 'ask', why: 'linked' });
  });

  it('links a table to itself with parent_id, and never to its own key', () => {
    const { canvas, plan } = open();
    expect(plan('categories', 'categories')).toMatchObject({ kind: 'new', isSelf: true, name: 'parent_id' });
    const next = applyLink(canvas, plan('categories', 'categories')!, 'new');
    expect(next.edges.at(-1)).toMatchObject({ sourceHandle: 'col-new-source', targetHandle: expect.stringMatching(/-target-r$/) });
    expect(columns(next.nodes, 'categories').map(({ name }) => name)).toEqual(['id', 'parent_id', 'name']);
  });

  it('has no plan for a main table with no key or more than one, but links to such a table', () => {
    const { plan } = open();
    expect(plan('imports', 'orders')).toBeNull();
    expect(plan('enrollments', 'orders')).toBeNull();
    expect(plan('categories', 'imports')).toMatchObject({ kind: 'new' });
    expect(plan('kelas', 'enrollments')).toMatchObject({ kind: 'use' });
  });

  it('gives a table without a key an id', () => {
    const { canvas, id } = open();
    expect(columns(addIdColumn(canvas.nodes, id('imports'), 'k'), 'imports')).toMatchObject([{ id: 'k', name: 'id', type: 'INT', is_pk: true, is_nullable: false, sort_order: 0 }, { sort_order: 1 }, {}]);
    const taken = open('CREATE TABLE logs (id VARCHAR(9), log_id INT);');
    expect(columns(addIdColumn(taken.canvas.nodes, taken.id('logs'), 'k'), 'logs')[0].name).toBe('log_id_1');
    expect(addIdColumn(canvas.nodes, id('users'), 'k')).toBe(canvas.nodes);
  });

  it('draws the link without changing the canvas', () => {
    const { canvas, plan } = open();
    const before = JSON.stringify(canvas);
    const preview = previewLink(canvas, plan('users', 'orders')!, ' approved by ');
    expect(columns(preview.nodes, 'orders').find(column => (column as any)._isPreview)).toMatchObject({ name: 'approved_by' });
    expect(preview.edges).toHaveLength(canvas.edges.length + 1);
    expect(JSON.stringify(canvas)).toBe(before);
  });

  it('comes out in SQL and DBML, and leaves the comments of saved DBML alone', () => {
    const { canvas, plan } = open();
    const saved = `// Our shop\n${erdToDBML(canvas.nodes, canvas.edges)}`;
    const next = applyLink(canvas, plan('kelas', 'orders')!, 'new');
    for (const dialect of ['postgresql', 'mysql'] as const) expect(generateAllTablesCode(dialect, next.nodes, next.edges, 'Shop')).toMatch(/fk_orders_kelas_id[\s\S]*REFERENCES\s+[`"]?kelas/);
    const dbml = syncDBMLWithCanvas(saved, next.nodes, next.edges);
    expect(dbml).toContain('// Our shop');
    expect(dbmlToERD(dbml).edges).toHaveLength(canvas.edges.length + 1);
  });
});

describe('ERD-014.18 what the bar says', () => {
  const { canvas, plan } = open();
  const table = (name: string) => canvas.nodes.find(node => node.data.name === name)!.data;

  it('names the first step', () => {
    expect(words(firstStepText(canvas.nodes, canvas.edges))).toEqual(['Click the main table first', 'The one other tables belong to, such as users.']);
    expect(words(firstStepText(canvas.nodes, []))[1]).toBe('The one other tables belong to.');
    expect(words(firstStepText(canvas.nodes, [], table('enrollments')))[1]).toBe('enrollments has 2 primary key columns, so it cannot be the main table.');
    expect(words(refusedTableText(table('imports')))).toEqual(['No primary key yet in imports', 'Other tables need one to point to.']);
    expect(words(refusedTableText(table('enrollments')))[1]).toBe('It has 2 primary key columns, and Link tables needs one. Click another table.');
  });

  it('says what the second click does', () => {
    expect(words(secondStepText(table('kelas'), null))).toEqual(['Now click the table that belongs to kelas', 'It gets a new column, kelas_id (int, optional).']);
    expect(words(secondStepText(table('kelas'), plan('kelas', 'orders')))[1]).toBe('orders gets kelas_id (int, optional).');
    expect(words(secondStepText(table('orders'), plan('orders', 'payments')))[1]).toBe('payments already has order_id. It will be linked, no column is added.');
    expect(words(secondStepText(table('users'), plan('users', 'orders')))[1]).toBe('orders already links to users with user_id. You name the new column next.');
    expect(words(secondStepText(table('categories'), plan('categories', 'categories')))[1]).toBe('Click categories again to link it to itself with parent_id (int, optional).');
  });

  it('asks for a name that is free', () => {
    const asked = plan('users', 'orders') as Parameters<typeof nameStepText>[0];
    expect(words(nameStepText(asked, ''))).toEqual(['Name the new column in orders', 'It already links to users with user_id. Say what this one is for.']);
    expect(nameStepText(asked, '')).toMatchObject({ example: 'approved_by', error: '', canLink: false });
    expect(nameStepText(asked, ' User ID ')).toMatchObject({ error: 'orders already has User_ID.', canLink: false });
    expect(nameStepText(asked, 'approved by')).toMatchObject({ error: '', canLink: true });
    expect(tidyColumnName(' approved  by ')).toBe('approved_by');
  });
});
