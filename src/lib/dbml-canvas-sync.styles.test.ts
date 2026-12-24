import { beforeAll, describe, expect, it, vi } from 'vitest';
import { columnOf, edit, newColumn, replaced, tableOf, type Canvas } from './__tests__/fixtures/canvas-edits';
import { syncDBMLWithCanvas } from './dbml-canvas-sync';
import { dbmlToERD } from './dbml-converter';
import { loadDbmlCore } from './dbml-core';

// Lets a test refuse a text that the parser reads.
const reader = vi.hoisted(() => ({ refused: undefined as RegExp | undefined }));
vi.mock('./dbml-converter', async original => {
  const converter = await original<typeof import('./dbml-converter')>();
  return {
    ...converter,
    dbmlToERD: (text: string) => {
      if (reader.refused?.test(text)) throw new Error('Refused');
      return converter.dbmlToERD(text);
    },
  };
});

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const addColumn = (table: string) => (canvas: Canvas) => { tableOf(canvas, table).data.columns.push(newColumn('extra')); };
const users = '\nTable users {\n  id int [pk] // never reused\n}\n';

describe('A brace on a line of its own', () => {
  it.each([
    ['Table orders', '// one per checkout\n'],
    ['Table orders as O', '// one per checkout\n'],
    ["Table orders [headercolor: #3498db, note: 'a { b']", '// one per checkout\n'],
    ['Table orders', '\n\n// one {per} checkout\n\n'],
    ['Table orders', '/*\n  one {per}\n  checkout\n*/\n'],
    ['Table orders', '\r\n'],
  ])('opens the table: %s %j', (header, between) => {
    const text = `${header} ${between}{ // open\n  id int [pk] // order number\n  total int // in cents\n}\n${users}`;

    expect(edit(text, () => {})).toBe(text);
    expect(edit(text, addColumn('orders'))).toBe(replaced(text, ['// in cents\n', '// in cents\n  extra INT\n']));
    expect(edit(text, addColumn('users'))).toBe(replaced(text, ['// never reused\n', '// never reused\n  extra INT\n']));
    expect(edit(text, canvas => { columnOf(canvas, 'orders', 'total').name = 'amount'; }))
      .toBe(replaced(text, ['total int // in cents', 'amount INT // in cents']));
    expect(edit(text, canvas => { tableOf(canvas, 'orders').data.name = 'sales'; }))
      .toBe(replaced(text, ['Table orders', 'Table sales']));
  });

  const everywhere = `Project shop // all of it
{
  database_type: 'PostgreSQL'
}

Table orders as O
{
  id int [pk]
  // the buyer
  user_id int
  total int

  Note // more
  {
    'заказы: one { per checkout' // for support
  }

  Indexes
  {
    // reports
    (user_id, total) [name: "by_user"] // slow without it
  }
}

Table users
{
  id int [pk] // never reused
}

Ref buyer // who pays
{
  O.user_id > users.id // required
}

TableGroup sales // {money}
{
  O
  users // everyone
}

Enum unused_kind
{
  a // first
}
`;

  it('opens every other block too', () => {
    expect(edit(everywhere, () => {})).toBe(everywhere);
    expect(edit(everywhere, addColumn('orders'))).toBe(replaced(everywhere, ['  total int\n', '  total int\n  extra INT\n']));
    expect(edit(everywhere, canvas => { columnOf(canvas, 'orders', 'user_id').name = 'buyer_id'; })).toBe(replaced(everywhere,
      ['  user_id int\n', '  buyer_id INT\n'],
      ['(user_id, total) [name: "by_user"]', '(buyer_id, total) [name: "by_user"]'],
      ['Ref buyer // who pays\n{\n  O.user_id > users.id // required\n}', 'Ref "buyer": orders.buyer_id > users.id // who pays // required']));
    expect(edit(everywhere, canvas => { tableOf(canvas, 'users').data.name = 'people'; })).toBe(replaced(everywhere,
      ['Table users', 'Table people'],
      ['Ref buyer // who pays\n{\n  O.user_id > users.id // required\n}', 'Ref "buyer": orders.user_id > people.id // who pays // required'],
      ['  users // everyone', '  people // everyone']));
    expect(edit(everywhere, canvas => { tableOf(canvas, 'orders').data.comment = 'One'; })).toBe(replaced(everywhere,
      ["  Note // more\n  {\n    'заказы: one { per checkout' // for support\n  }", "  Note: 'One' // more // for support"]));
  });

  it('opens checks too, so only the check the app does not read is written again', () => {
    const text = 'Table users\n{\n  id int [pk] // never reused\n  Checks // by hand\n  {\n    `id > 0` // no zero\n  }\n}\n';
    const { nodes, edges } = dbmlToERD('Table users {\n  id int [pk]\n  Checks {\n    `id > 0`\n  }\n}\n');

    expect(syncDBMLWithCanvas(text, nodes, edges)).toBe(
      'Table users\n{\n  id int [pk] // never reused\n  Checks { // by hand\n    // no zero\n    `id > 0`\n  }\n}\n');
  });
});

describe('Blocks and notes written in other ways', () => {
  it('keeps the comments of a note, wherever its text is', () => {
    for (const note of ["Note { 'One' }", "Note { // a\n    'One' // b\n  }", 'Note: // a\n    "One"', "Note:\n    // a\n    '''One'''"]) {
      const text = `Table orders as O {\n  id int [pk]\n  ${note} // c\n}\n`;
      const comments = [...note.match(/\/\/ \w/g) ?? [], '// c'].join(' ');

      expect(edit(text, addColumn('orders'))).toBe(replaced(text, ['[pk]\n', '[pk]\n  extra INT\n']));
      expect(edit(text, canvas => { tableOf(canvas, 'orders').data.comment = 'Two'; })).toBe(replaced(text, [`${note} // c`, `Note: 'Two' ${comments}`]));
    }
  });

  it('writes indexes on one line again as a whole, and only when one of them changes', () => {
    const text = `Table orders {
  id int [pk]
  total int
  Indexes { total [name: "a"] (id, total) [name: "b"] } // reports
  Note: 'One per checkout' // for support
}
`;
    const lines = (total: string) => `Indexes { // reports\n    (${total}) [name: "a"]\n    (id, ${total}) [name: "b"]\n  }`;

    expect(edit(text, addColumn('orders'))).toBe(replaced(text, ['total int\n', 'total int\n  extra INT\n']));
    expect(edit(text, canvas => { columnOf(canvas, 'orders', 'total').name = 'amount'; })).toBe(replaced(text,
      ['total int', 'amount INT'], ['Indexes { total [name: "a"] (id, total) [name: "b"] } // reports', lines('amount')]));

    // DBML has no column without a name, so nothing can read this text back. It still has to be whole.
    const canvas: Canvas = dbmlToERD(text);
    columnOf(canvas, 'orders', 'total').name = '';
    const between = syncDBMLWithCanvas(text, canvas.nodes, canvas.edges);
    columnOf(canvas, 'orders', '').name = 'amount';
    expect(syncDBMLWithCanvas(between, canvas.nodes, canvas.edges)).toBe(replaced(text,
      ['total int', 'amount INT'], ['Indexes { total [name: "a"] (id, total) [name: "b"] } // reports', lines('amount')]));
  });

  it('writes checks on one line again as a whole, and only when one of them changes', () => {
    const text = 'Table orders {\n  id int [pk]\n  Indexes { id [name: "a"] }\n  Checks { `id > 0` [name: \'a\'] `id < 9` } // sane\n}\n';
    const line = "Checks { `id > 0` [name: 'a'] `id < 9` } // sane";

    expect(edit(text, addColumn('orders'))).toBe(replaced(text, ['[pk]\n', '[pk]\n  extra INT\n']));
    expect(edit(text, canvas => { tableOf(canvas, 'orders').data.constraints!.find(item => item.name === 'a')!.expression = 'id > 1'; }))
      .toBe(replaced(text, [line, "Checks { // sane\n    `id < 9`\n    `id > 1` [name: 'a']\n  }"]));
  });

  it('puts the comment of a check above it once the canvas has that check too', () => {
    // The app reads no check with a comment behind it.
    const text = 'Table orders {\n  id int [pk] // order number\n  Checks {\n    `id > 0` // no zero\n  }\n}\n';
    const check = { id: 'check', entity_id: 'orders', kind: 'check' as const, column_ids: [], expression: 'id > 0' };

    expect(edit(text, addColumn('orders'))).toBe(replaced(text, ['// order number\n', '// order number\n  extra INT\n']));
    expect(edit(text, canvas => { tableOf(canvas, 'orders').data.constraints = [check]; }))
      .toBe(replaced(text, ['`id > 0` // no zero', '// no zero\n    `id > 0`']));
  });

  it('puts block comments where DBML allows them', () => {
    const text = `Table orders as O { /*
  one per checkout */
  /* a */ /* b */ id int [pk] // c
  total int [
    not null // d
  ] /* e */
  paid int /* f */
}
`;
    expect(edit(text, canvas => {
      for (const column of tableOf(canvas, 'orders').data.columns) column.type = 'BIGINT';
    })).toBe(replaced(text,
      ['/* a */ /* b */ id int [pk] // c', '/* a */\n  /* b */\n  id BIGINT [pk, not null] // c'],
      ['total int [\n    not null // d\n  ] /* e */', '/* e */\n  total BIGINT [not null] // d'],
      ['paid int /* f */', 'paid BIGINT /* f */']));
  });

  it('joins a comment over several lines only in a table that is written again as a whole', () => {
    const teams = 'Table teams as T {\n  /* many\n     per person */\n  id int [pk]\n}\n';
    const text = `/* people
   and teams */
Table members as M { /* who
    is in it */
  user_id int [pk] // a {person}
  /* not
     the owner */
  team_id int [pk]
}

${teams}
Ref: M.team_id > T.id /* one
  each */ // required
`;
    // The key stays (user_id, team_id), so with its columns in another order it needs a line of its own.
    expect(edit(text, canvas => { tableOf(canvas, 'members').data.columns.reverse(); })).toBe(`/* people
   and teams */
Table members { /* who is in it */
  /* not the owner */
  team_id INT [pk, not null]
  user_id INT [pk, not null] // a {person}
  Indexes {
    (user_id, team_id) [pk]
  }
}

${teams}
/* one
  each */
Ref: members.team_id > teams.id // required
`);
  });

  it('loses only the comments of the changed table when the app cannot read them there', () => {
    const text = `// top\nTable orders { // sales\n  id int [pk]\n  total int // in cents\n}\n${users}\nRef: orders.id > users.id // required\n`;

    reader.refused = /BIGINT.*in cents/;
    const next = edit(text, canvas => { columnOf(canvas, 'orders', 'total').type = 'BIGINT'; });
    reader.refused = undefined;
    expect(next).toBe(replaced(text, ['Table orders { // sales\n  id int [pk]\n  total int // in cents\n', 'Table orders {\n  id INT [pk, not null]\n  total BIGINT\n']));
  });
});

describe('An enum the canvas does not show', () => {
  const kind = '\n// how far\nEnum orders_status { // from the old shop\n  open // not paid\n  paid\n}\n';

  it('stays in a table with an alias or settings, where the app reads it as text', () => {
    const text = `Table orders as O {\n  id int [pk]\n  status orders_status // now\n}\n${kind}`;

    expect(edit(text, addColumn('orders'))).toBe(replaced(text, ['// now\n', '// now\n  extra INT\n']));
    expect(edit(text, canvas => { columnOf(canvas, 'orders', 'status').name = 'state'; }))
      .toBe(replaced(text, ['status orders_status // now', 'state VARCHAR // now']));
  });

  it('is written again with its comments once a column on the canvas uses it', () => {
    const text = `Table orders {\n  id int [pk] // order number\n}\n${kind}`;

    expect(edit(text, canvas => {
      tableOf(canvas, 'orders').data.columns.push({ ...newColumn('status', 'ENUM'), enum_values: 'open, paid, late' } as any);
    })).toBe(replaced(text, ['// order number\n', '// order number\n  status orders_status\n'], ['  paid\n', '  paid\n  late\n']));
  });
});

describe('A text that cannot be updated', () => {
  it('is generated from the canvas, or stays when that fails too', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { nodes, edges } = dbmlToERD('Table users {\n  id int [pk]\n}\n');
    const broken = [{ ...nodes[0], data: { ...nodes[0].data, columns: [{ ...nodes[0].data.columns[0], type: undefined as any }] } }];

    expect(syncDBMLWithCanvas(null as any, nodes, edges)).toBe('Table users {\n  id INT [pk, not null]\n}\n');
    expect(syncDBMLWithCanvas('// old text', broken, edges)).toBe('// old text');
    expect(log).toHaveBeenCalledTimes(3);
    log.mockRestore();
  });
});
