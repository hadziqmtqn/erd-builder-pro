import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { syncDBMLWithCanvas } from './dbml-canvas-sync';
import { applyDBMLMetadata, dbmlToERD, erdToDBML } from './dbml-converter';
import { loadDbmlCore } from './dbml-core';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

interface Canvas { nodes: Node<Entity>[]; edges: Edge[] }

const tableOf = (canvas: Canvas, name: string) => canvas.nodes.find(node => node.data.name === name)!;
const columnOf = (canvas: Canvas, table: string, name: string) => tableOf(canvas, table).data.columns.find(item => item.name === name)!;
const newColumn = (name: string, type = 'INT') => ({ id: `new-${name}`, name, type, is_pk: false, is_nullable: true });

function addTable(canvas: Canvas, name: string, columns = [{ ...newColumn('id'), is_pk: true, is_nullable: false }]) {
  canvas.nodes.push({ id: name, type: 'entity', position: { x: 0, y: 0 }, data: { id: name, name, x: 0, y: 0, color: '#000', columns } } as Node<Entity>);
}

function removeTable(canvas: Canvas, name: string) {
  const { id } = tableOf(canvas, name);
  canvas.nodes = canvas.nodes.filter(node => node.id !== id);
  canvas.edges = canvas.edges.filter(edge => edge.source !== id && edge.target !== id);
}

/** The text after a change on the canvas that shows `text`. */
function edit(text: string, change: (canvas: Canvas) => void): string {
  const canvas: Canvas = dbmlToERD(text);
  change(canvas);
  const next = syncDBMLWithCanvas(text, canvas.nodes, canvas.edges);
  // Text that has just been written describes the canvas, so the next save leaves it alone.
  expect(syncDBMLWithCanvas(next, canvas.nodes, canvas.edges)).toBe(next);
  return next;
}

/** `text` with these parts replaced. Each one has to be in it exactly once. */
function replaced(text: string, ...parts: [string, string][]): string {
  return parts.reduce((result, [from, to]) => {
    expect(result.split(from), from).toHaveLength(2);
    return result.replace(from, () => to);
  }, text);
}

const sales = `// Sales schema, written by hand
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

describe('DBML text the user wrote, after a change on the canvas', () => {
  it('stays byte for byte while it still describes the canvas', () => {
    expect(edit(sales, canvas => {
      canvas.nodes.reverse();
      canvas.edges.reverse();
      canvas.nodes[0].position = { x: 900, y: 40 };
    })).toBe(sales);
  });

  it('gets a line for a new column', () => {
    expect(edit(sales, canvas => { tableOf(canvas, 'users').data.columns.push({ ...newColumn('phone', 'VARCHAR'), max_length: 20 }); })).toBe(replaced(sales,
      ["[unique, default: 'a // b {']\n", "[unique, default: 'a // b {']\n  phone VARCHAR(20)\n"]));
  });

  it('gets a new line only for the column that changed, with its comment', () => {
    expect(edit(sales, canvas => { columnOf(canvas, 'orders', 'created_at').is_nullable = true; })).toBe(replaced(sales,
      ['created_at timestamp [not null, default: `now()`]', 'created_at TIMESTAMP [default: `now()`]']));
    expect(edit(sales, canvas => { columnOf(canvas, 'users', 'id').type = 'BIGINT'; })).toBe(replaced(sales,
      ['id int [pk, increment]   // never reused', 'id BIGINT [pk, not null] // never reused']));
  });

  it('follows a renamed column into its index and its relation', () => {
    expect(edit(sales, canvas => { columnOf(canvas, 'orders', 'user_id').name = 'buyer id'; })).toBe(replaced(sales,
      ['user_id int [ref: > U.id] // the buyer', '"buyer id" INT // the buyer'],
      ['(user_id, status)', '("buyer id", status)'],
      ['// tags go with the order\n', '// tags go with the order\nRef: orders."buyer id" > users.id\n']));
  });

  it('follows a renamed table into its relations and its TableGroup', () => {
    expect(edit(sales, canvas => { tableOf(canvas, 'orders').data.name = 'checkouts'; })).toBe(replaced(sales,
      ['Enum orders_status {', 'Enum checkouts_status {'],
      ['Table orders {', 'Table checkouts {'],
      ['user_id int [ref: > U.id] // the buyer', 'user_id INT // the buyer'],
      ['status orders_status', 'status checkouts_status'],
      ['Ref order_tag: order_tags.order_id > orders.id', 'Ref "order_tag": order_tags.order_id > checkouts.id'],
      ['// tags go with the order\n', '// tags go with the order\nRef: checkouts.user_id > users.id\n'],
      ['orders // main table', 'checkouts // main table']));
  });

  it('loses a deleted table everywhere, also in its TableGroup, and nothing else', () => {
    const next = edit(sales, canvas => removeTable(canvas, 'orders'));

    expect(next).toBe(replaced(sales,
      ["Enum orders_status {\n  open [note: 'not paid']  // not paid yet\n  paid\n}\n\n", ''],
      [sales.slice(sales.indexOf('Table orders {'), sales.indexOf('Table order_tags')), '\n'],
      ['Ref order_tag: order_tags.order_id > orders.id [delete: cascade] // tags go with the order\n', ''],
      ['  orders // main table\n', '']));
  });

  it('gets a new table and a new relation next to the others', () => {
    expect(edit(sales, canvas => {
      addTable(canvas, 'invoices', [newColumn('order_id')]);
      canvas.edges.push({
        id: 'new', source: 'invoices', target: tableOf(canvas, 'orders').id,
        sourceHandle: 'col-new-order_id-source', targetHandle: `col-${columnOf(canvas, 'orders', 'id').id}-target`,
      });
    })).toBe(replaced(sales,
      ['  tag varchar(20) [pk]\n}\n', '  tag varchar(20) [pk]\n}\n\nTable invoices {\n  order_id INT\n}\n'],
      ['// tags go with the order\n', '// tags go with the order\nRef: invoices.order_id > orders.id\n']));
  });

  it('loses only the relation that was deleted, also when it is part of a column', () => {
    expect(edit(sales, canvas => { canvas.edges = canvas.edges.filter(edge => edge.source !== tableOf(canvas, 'orders').id && edge.target !== tableOf(canvas, 'users').id); })).toBe(replaced(sales,
      ['user_id int [ref: > U.id] // the buyer', 'user_id INT // the buyer']));
  });

  it('keeps the names as the user spelled them, with capitals and with a schema', () => {
    const text = `Table core.Users {
  Id int [pk]
}

Table Orders {
  id int [pk]
  UserId int
  Status Orders_Status
}

Enum Orders_Status {
  open
  paid
}

Ref: Orders.UserId > core.Users.Id

TableGroup people { core.Users }
`;
    expect(edit(text, canvas => { tableOf(canvas, 'orders').data.columns.push(newColumn('total')); })).toBe(replaced(text,
      ['  Status Orders_Status\n', '  Status Orders_Status\n  total INT\n']));
    expect(edit(text, canvas => { canvas.edges[0].data = { ...canvas.edges[0].data, on_delete: 'CASCADE' }; })).toBe(replaced(text,
      ['Ref: Orders.UserId > core.Users.Id', 'Ref: Orders.UserId > core.Users.Id [delete: cascade]']));
    expect(edit(text, canvas => { tableOf(canvas, 'orders').data.name = 'checkouts'; })).toBe(replaced(text,
      ['Table Orders {', 'Table checkouts {'],
      ['Status Orders_Status', 'Status checkouts_Status'],
      ['Enum Orders_Status {', 'Enum checkouts_Status {'],
      ['Ref: Orders.UserId > core.Users.Id', 'Ref: checkouts.UserId > core.Users.Id']));
  });

  it('keeps what the app does not read, such as an index on an expression', () => {
    const text = `Table users {
  id int [pk]
  email text
  Indexes {
    // case does not matter
    (\`lower(email)\`) [name: "by_email"]
  }
}
`;
    expect(edit(text, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); })).toBe(replaced(text,
      ['  email text\n', '  email text\n  age INT\n']));
  });

  it('reads a value over several lines as part of its line', () => {
    const text = `Table users {
  id int [pk] // never reused
  Note: 'People who can log in.
Table fake { // no comment'
  Checks {
    \`id > 0
      AND id < 9\`
  }
}

// everyone else
Table guests {
  id int [pk]
}
`;
    expect(edit(text, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); })).toBe(replaced(text,
      ['// never reused\n', '// never reused\n  age INT\n']));
    expect(edit(text, canvas => { tableOf(canvas, 'users').data.comment = 'one\ntwo'; })).toBe(replaced(text,
      ["'People who can log in.\nTable fake { // no comment'", "'one\ntwo'"]));
  });

  it('keeps a many-to-many relation, which the app shows as a table, until that table is changed', () => {
    const text = `TABLE posts {
  id int [pk]
}

TABLE tags as T {
  id int [pk, increment] // never reused
  name text
}

Ref: T.id <> posts.id // a post has many tags
`;
    const inline = replaced(text, ['increment]', 'increment, ref: <> posts.id]'], ['\nRef: T.id <> posts.id // a post has many tags\n', '']);
    // Saving gives every table its key.
    const save = (source: string) => (canvas: Canvas) => { canvas.nodes = applyDBMLMetadata(canvas.nodes, source); };

    expect(edit(text, save(text))).toBe(text);
    expect(edit(inline, save(inline))).toBe(inline);
    expect(edit(text, canvas => { columnOf(canvas, 'tags', 'name').type = 'JSON'; })).toBe(replaced(text, ['name text', 'name JSON']));
    expect(edit(inline, canvas => { columnOf(canvas, 'tags', 'name').type = 'JSON'; })).toBe(replaced(inline, ['name text', 'name JSON']));
    const table = (a: string, b: string, more = '') => `
Table ${a}_${b} {
  ${a}_id INT [pk, not null]
  ${b}_id INT [pk, not null]
${more}  Indexes {
    (${a}_id, ${b}_id) [pk]
  }
}
`;
    const relations = (a: string, b: string) => `Ref: ${a}_${b}.${a}_id > ${a}.id\nRef: ${a}_${b}.${b}_id > ${b}.id\n`;
    expect(edit(text, canvas => { tableOf(canvas, 'tags_posts').data.columns.push(newColumn('place')); })).toBe(replaced(text,
      ['  name text\n}\n', `  name text\n}\n${table('tags', 'posts', '  place INT\n')}`],
      ['Ref: T.id <> posts.id // a post has many tags\n', `// a post has many tags\n${relations('tags', 'posts')}`]));
    expect(edit(inline, canvas => { columnOf(canvas, 'tags', 'id').default_value = '1'; }).trimEnd()).toBe(replaced(inline,
      ['  id int [pk, increment, ref: <> posts.id]', '  id INT [pk, not null, default: 1]'],
      ['  name text\n}\n', `  name text\n}\n${table('posts', 'tags')}\n${relations('posts', 'tags')}`]).trimEnd());
  });

  it('leaves the other tables alone when a table has to be written again as a whole', () => {
    const text = `TABLE members {
  user_id int [pk] // who
  team_id int [pk]
}

TABLE posts {
  id int [pk]
}

TABLE tags {
  id int [pk]
}

Ref: tags.id <> posts.id // a post has many tags
`;
    // The key stays (user_id, team_id), so with its columns in another order it needs a line of its own.
    expect(edit(text, canvas => { tableOf(canvas, 'members').data.columns.reverse(); })).toBe(replaced(text,
      ['TABLE members {\n  user_id int [pk] // who\n  team_id int [pk]\n}', `Table members {
  team_id INT [pk, not null]
  user_id INT [pk, not null] // who
  Indexes {
    (user_id, team_id) [pk]
  }
}`]));
  });

  it('leaves a note, checks and indexes in the order the user gave them', () => {
    const text = `Table users {
  id int [pk]
  email text

  Note: 'People who can log in'

  Checks {
    \`id > 0\`
  }

  // the login looks here
  Indexes {
    email [unique]
  }
}
`;
    expect(edit(text, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); }))
      .toBe(replaced(text, ['  email text\n', '  email text\n  age INT\n']));
    expect(edit(text, canvas => { tableOf(canvas, 'users').data.comment = 'Everyone'; }))
      .toBe(replaced(text, ["  Note: 'People who can log in'", "  Note: 'Everyone'"]));

    // The app reads no checks below indexes, so new ones go above.
    const indexed = 'Table users {\n  id int [pk]\n  Indexes {\n    id [name: "by_id"]\n  }\n}\n';
    const check = { id: 'check', entity_id: 'users', kind: 'check' as const, column_ids: [], expression: 'id > 0' };
    expect(edit(indexed, canvas => { tableOf(canvas, 'users').data.constraints = [check]; }))
      .toBe(replaced(indexed, ['  Indexes', '  Checks {\n    `id > 0`\n  }\n  Indexes']));
  });

  it('writes a new note over an empty one', () => {
    const text = "TABLE users as U {\n  id int [pk]\n  Note: '' // later\n}\n";

    expect(edit(text, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); })).toBe(replaced(text, ['[pk]\n', '[pk]\n  age INT\n']));
    expect(edit(text, canvas => { tableOf(canvas, 'users').data.comment = 'People'; })).toBe(replaced(text, ["''", "'People'"]));
  });

  it('keeps a TableGroup when its last table is deleted', () => {
    const tables = 'Table a {\n  id int\n}\n\nTable b {\n  id int\n}\n\n';

    expect(edit(`${tables}Table c {\n  id int\n}\n\nTableGroup one { a }\n\nTableGroup two {\n  // later\n  b\n}\n`, canvas => {
      removeTable(canvas, 'a');
      removeTable(canvas, 'b');
    })).toBe('Table c {\n  id int\n}\n\nTableGroup one {  }\n\nTableGroup two {\n  // later\n}\n');
  });
});

describe('DBML text the app cannot read', () => {
  it('is written again from the canvas, with its comments and its TableGroup', () => {
    const saved = `// written by hand
Table users {
  id int [pk] // never reused
  created_at timestamp [default: now()]
}

TableGroup people {
  users // everyone
}
`;
    const canvas: Canvas = dbmlToERD(saved.replace('now()', '`now()`'));
    addTable(canvas, 'orders');

    const next = syncDBMLWithCanvas(saved, canvas.nodes, canvas.edges);
    expect(next).toBe(`// written by hand
Table users {
  id INT [pk, not null] // never reused
  created_at TIMESTAMP [default: \`now()\`]
}

Table orders {
  id INT [pk, not null]
}

TableGroup people {
  users // everyone
}
`);
    expect(syncDBMLWithCanvas(next, canvas.nodes, canvas.edges)).toBe(next);
  });

  it('loses only the block that makes it unreadable', () => {
    const readable = '// written by hand\nTable users {\n  id INT [pk, not null] // never reused\n}\n';
    const { nodes, edges } = dbmlToERD(readable);

    expect(syncDBMLWithCanvas(`${readable}\nNote draft {\n  'Not final'\n}\n`, nodes, edges)).toBe(readable);
  });

  it('is replaced when it is the SQL the ERD was made from', () => {
    const { nodes, edges } = dbmlToERD('Table users {\n  id int [pk]\n}');

    expect(syncDBMLWithCanvas("-- people\nCREATE TABLE users (\n  id INT PRIMARY KEY,\n  name TEXT DEFAULT 'a;b'\n);", nodes, edges).trim())
      .toBe(erdToDBML(nodes, edges).trim());
  });

  it('keeps every line while two new columns still have the same name', () => {
    const canvas: Canvas = dbmlToERD(sales);
    const { columns } = tableOf(canvas, 'users').data;
    columns.push(newColumn('new_column', 'VARCHAR'), { ...newColumn('new_column', 'VARCHAR'), id: 'second' });
    const between = syncDBMLWithCanvas(sales, canvas.nodes, canvas.edges);
    expect(between).toBe(replaced(sales, ["b {']\n", "b {']\n  new_column VARCHAR\n  new_column VARCHAR\n"]));
    expect(syncDBMLWithCanvas(between, canvas.nodes, canvas.edges)).toBe(between);

    columns.at(-1)!.name = 'phone';
    expect(syncDBMLWithCanvas(between, canvas.nodes, canvas.edges)).toBe(replaced(sales, ["b {']\n", "b {']\n  new_column VARCHAR\n  phone VARCHAR\n"]));
  });

  it('keeps every line while a new table has no columns', () => {
    const canvas: Canvas = dbmlToERD(sales);
    addTable(canvas, 'new_table', []);
    const between = syncDBMLWithCanvas(sales, canvas.nodes, canvas.edges);
    expect(between).toContain('Table new_table {\n}');

    tableOf(canvas, 'new_table').data.columns.push(newColumn('id'));
    expect(syncDBMLWithCanvas(between, canvas.nodes, canvas.edges)).toBe(replaced(sales,
      ['  tag varchar(20) [pk]\n}\n', '  tag varchar(20) [pk]\n}\n\nTable new_table {\n  id INT\n}\n']));
  });
});

describe('DBML text after Undo', () => {
  /** The texts while the changes are made one by one, and then the text after Undo of each number of changes. */
  function undo(text: string, ...changes: ((canvas: Canvas) => void)[]) {
    const canvases: Canvas[] = [dbmlToERD(text)];
    const texts = [text];
    for (const change of changes) {
      const next = structuredClone(canvases.at(-1)!);
      change(next);
      canvases.push(next);
      texts.push(syncDBMLWithCanvas(texts.at(-1)!, next.nodes, next.edges));
    }
    return { texts, back: (count: number, from = texts.at(-1)!) => {
      const { nodes, edges } = canvases.at(-1 - count)!;
      return syncDBMLWithCanvas(from, nodes, edges);
    } };
  }

  it('has the comments of a deleted table again', () => {
    const { texts, back } = undo(sales,
      canvas => { canvas.edges = []; },
      canvas => removeTable(canvas, 'orders'),
      canvas => { columnOf(canvas, 'users', 'id').type = 'BIGINT'; });

    expect(texts.at(-1)).not.toContain('// reports');
    expect(back(1)).toBe(texts[2]);
    expect(back(2)).toBe(texts[1]);
    expect(back(3)).toBe(sales);
    expect(back(3, back(1))).toBe(sales);
  });

  it('has the names of a deleted table again as the user spelled them', () => {
    const text = 'Table Users {\n  Id int [pk]\n}\n\n// orders\nTable Orders {\n  Id int [pk] // never reused\n  Status Orders_Status\n}\n\nEnum Orders_Status {\n  Open\n}\n';

    expect(undo(text, canvas => removeTable(canvas, 'orders')).back(1)).toBe(text);
  });

  it('has the comments again while two new columns still have the same name', () => {
    const { texts, back } = undo(sales,
      canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('new_column'), { ...newColumn('new_column'), id: 'second' }); },
      canvas => removeTable(canvas, 'orders'));

    expect(back(1)).toBe(texts[1]);
    expect(back(2, back(1))).toBe(sales);
  });

  it('is the same after a change that was taken back by hand', () => {
    const text = 'Table orders {\n  id int [pk]\n  status   orders_status // paid?\n}\n\nEnum orders_status {\n  open\n}\n';
    const { texts, back } = undo(text,
      canvas => { columnOf(canvas, 'orders', 'id').type = 'BIGINT'; },
      canvas => { columnOf(canvas, 'orders', 'id').type = 'INT'; },
      canvas => { tableOf(canvas, 'orders').data.name = 'checkouts'; });

    expect(texts[2]).toBe(text);
    expect(back(2)).toBe(texts[1]);
  });

  it('keeps what the user wrote after the change', () => {
    const { texts, back } = undo(sales, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); });
    const typed = replaced(texts[1], ['// the end', '// the very end']);

    expect(back(1, typed)).toBe(replaced(sales, ['// the end', '// the very end']));
  });

  it('does not come back for a canvas that differs only in capitals', () => {
    const { texts } = undo(sales, canvas => { columnOf(canvas, 'users', 'email').default_value = "'x'"; });
    const canvas: Canvas = dbmlToERD(sales);
    columnOf(canvas, 'users', 'email').default_value = "'A // B {'";

    expect(syncDBMLWithCanvas(texts[1], canvas.nodes, canvas.edges)).toContain("'A // B {'");
  });
});

describe('DBML text without anything to compare', () => {
  it('is generated when there is none', () => {
    const { nodes, edges } = dbmlToERD(sales);

    expect(syncDBMLWithCanvas(' \n', nodes, edges)).toBe(erdToDBML(nodes, edges));
  });

  it('stays as it is until the parser is loaded', async () => {
    const { nodes, edges } = dbmlToERD(sales);
    vi.resetModules();
    const { syncDBMLWithCanvas: syncWithoutParser } = await import('./dbml-canvas-sync');

    expect(syncWithoutParser(sales, nodes.slice(1), edges)).toBe(sales);
  });
});
