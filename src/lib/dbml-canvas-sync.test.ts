import { beforeAll, describe, expect, it } from 'vitest';
import { addTable, columnOf, edit, newColumn, removeTable, replaced, sales, tableOf, type Canvas } from './__tests__/fixtures/canvas-edits';
import { applyDBMLMetadata } from './dbml-converter';
import { loadDbmlCore } from './dbml-core';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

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

  it.each([
    "'first line\nsecond line here'",
    "'first {\nsecond line here'",
    "'first\n}\nsecond line here'",
    "'first ]\nsecond // line'",
    "'Price in cents\n\nRef: JIRA-123'",
    "'''C:\\\\dir\\\\'''",
    "'''two } \\\\\\'''",
  ])('gets a line for a new column next to the column comment %j', note => {
    const text = `// Written by hand\nTable products { // sold\n  id INT [pk, not null, note: ${note}] // never reused\n}\n\nTable orders {\n  id INT [pk, not null]\n}\n\nTableGroup shop {\n  products\n}\n`;
    const next = edit(text, canvas => { tableOf(canvas, 'products').data.columns.push(newColumn('stock')); });

    expect(next).toBe(replaced(text, ['// never reused\n', '// never reused\n  stock INT\n']));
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

    // New checks go above the indexes, as in the text the app writes.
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
