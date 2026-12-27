import { beforeAll, describe, expect, it } from 'vitest';
import type { Entity } from '@/types';
import { diagramState } from '@/components/notes/notes-companion-erd-state';
import { columnOf, edit, newColumn, removeTable, replaced, tableOf, type Canvas } from './__tests__/fixtures/canvas-edits';
import { syncDBMLWithCanvas } from './dbml-canvas-sync';
import { applyDBMLMetadata, dbmlToERD, erdToDBML } from './dbml-converter';
import { loadDbmlCore } from './dbml-core';
import { edgeToRelationship } from './diagram-payload';
import { erdCanvasFromDiagram } from './erd-canvas-data';
import { readPendingERDCanvas } from './erd-draft-canvas';
import { diagramSnapshotToCanvas } from './history-diagram';
import { generateAllTablesCode } from './sql-generator-all';
import { fitTableDetails } from './table-details';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const usersWith = (...indexes: string[]) => `Table users {
  id bigint [pk]
  email varchar(255)
  status varchar(20)
  Indexes {
    (email, status) [name: "users_email_status"]
${indexes.map(index => `    ${index}\n`).join('')}  }
}
`;
const indexesOf = (data: Entity) => data.indexes!.map(index =>
  [index.name, index.column_ids.map(id => data.columns.find(column => column.id === id)?.name)]);

const EXPRESSION_INDEXES: [string, string][] = [
  ['unique', '(email, `lower(status)`) [unique, name: "x"]'],
  ['not unique', '(email, `lower(status)`) [name: "x"]'],
  ['unique, without a name', '(email, `lower(status)`) [unique]'],
  ['not unique, without settings', '(email, `lower(status)`)'],
  ['with the expression first', '(`lower(status)`, email) [unique, name: "x"]'],
  ['with two columns', '(id, email, `lower(status)`) [unique, name: "x"]'],
  ['with two expressions', '(email, `lower(status)`, `id * 2`) [unique, name: "x"]'],
  ['with only an expression', '`lower(status)` [unique, name: "x"]'],
];

describe.each(EXPRESSION_INDEXES)('BUG-173 an index with an expression, %s', (_form, index) => {
  it('is left out as a whole, next to the indexes on columns', () => {
    expect(indexesOf(dbmlToERD(usersWith(index)).nodes[0].data)).toEqual([['users_email_status', ['email', 'status']]]);
  });

  it.each(['postgresql', 'mysql', 'laravel_migration', 'prisma', 'goravel_migration'] as const)('is not in the %s export', format => {
    const write = (text: string) => {
      const { nodes, edges } = dbmlToERD(text);
      return generateAllTablesCode(format, nodes, edges, 'shop');
    };

    expect(write(usersWith(index))).toBe(write(usersWith()));
  });

  it('is not in the generated DBML', () => {
    const write = (text: string) => {
      const { nodes, edges } = dbmlToERD(text);
      return erdToDBML(nodes, edges);
    };

    expect(write(usersWith(index))).toBe(write(usersWith()));
  });
});

it('BUG-173 makes no primary key of the columns outside an expression', () => {
  const { constraints, columns } = dbmlToERD(usersWith('(email, `lower(status)`) [pk]').replace(' [pk]\n', '\n')).nodes[0].data;

  expect(constraints).toEqual([]);
  expect(columns.some(column => column.is_pk)).toBe(false);
});

it('BUG-173 reads a column in backticks as that column', () => {
  expect(indexesOf(dbmlToERD(usersWith('(status, `email`) [unique, name: "x"]')).nodes[0].data))
    .toEqual([['users_email_status', ['email', 'status']], ['x', ['status', 'email']]]);
});

const shop = `// My shop
Table users as U {
  id bigint [pk]
  email varchar(255) // login
  status varchar(20)

  Indexes {
    // case does not matter
    (email, \`lower(status)\`) [unique, name: "by_login"] // by hand
    status [name: "by_status"]
  }
}

Table orders {
  id bigint [pk]
  user_id bigint [ref: > U.id] // the buyer
}
`;
const byLogin = '(email, `lower(status)`) [unique, name: "by_login"] // by hand';

/** Deletes a column with its indexes, as the table editor does. */
function removeColumn(canvas: Canvas, table: string, name: string) {
  const { data } = tableOf(canvas, table);
  const columns = data.columns.filter(column => column.name !== name);
  Object.assign(data, fitTableDetails(data, columns), { columns });
}

function addIndex(canvas: Canvas, table: string, name: string, ...columns: string[]) {
  const { data } = tableOf(canvas, table);
  data.indexes!.push({ id: name, entity_id: data.id, name, column_ids: columns.map(column => columnOf(canvas, table, column).id) });
}

describe('BUG-173 the line of an index with an expression, after a change on the canvas', () => {
  it('stays when a column is added to its table', () => {
    expect(edit(shop, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); })).toBe(replaced(shop,
      ['  status varchar(20)\n', '  status varchar(20)\n  age INT\n']));
  });

  it('stays when its table gets a new name', () => {
    expect(edit(shop, canvas => { tableOf(canvas, 'users').data.name = 'people'; })).toBe(replaced(shop,
      ['Table users as U {', 'Table people as U {'],
      ['user_id bigint [ref: > U.id] // the buyer\n}\n', 'user_id BIGINT // the buyer\n}\n\nRef: orders.user_id > people.id']));
  });

  it('gets the new name of its column', () => {
    expect(edit(shop, canvas => { columnOf(canvas, 'users', 'email').name = 'e mail'; })).toBe(replaced(shop,
      ['email varchar(255) // login', '"e mail" VARCHAR(255) // login'],
      ['(email, `lower(status)`)', '("e mail", `lower(status)`)']));
  });

  it('keeps its expression when a column in it gets a new name or goes', () => {
    expect(edit(shop, canvas => { columnOf(canvas, 'users', 'status').name = 'state'; })).toBe(replaced(shop,
      ['status varchar(20)', 'state VARCHAR(20)'],
      ['    status [name', '    (state) [name']));
    expect(edit(shop, canvas => removeColumn(canvas, 'users', 'status'))).toBe(replaced(shop,
      ['  status varchar(20)\n', ''],
      ['    status [name: "by_status"]\n', '']));
  });

  it('stays when another index is added or deleted', () => {
    expect(edit(shop, canvas => addIndex(canvas, 'users', 'by_email', 'email'))).toBe(replaced(shop,
      ['    status [name: "by_status"]\n', '    status [name: "by_status"]\n    (email) [name: "by_email"]\n']));
    expect(edit(shop, canvas => { tableOf(canvas, 'users').data.indexes = []; })).toBe(replaced(shop,
      ['    status [name: "by_status"]\n', '']));
  });

  it('goes with a column it names, and only then', () => {
    const next = edit(shop, canvas => removeColumn(canvas, 'users', 'email'));

    expect(next).toBe(replaced(shop, ['  email varchar(255) // login\n', ''], [`    ${byLogin}\n`, '']));
  });

  it('goes with its table', () => {
    const next = edit(shop, canvas => removeTable(canvas, 'users'));

    expect(next).not.toContain('by_login');
    expect(dbmlToERD(next).nodes.map(node => node.data.name)).toEqual(['orders']);
  });

  it('stays in a block on one line, also when that block gets another index', () => {
    const text = replaced(shop, [shop.slice(shop.indexOf('  Indexes {'), shop.indexOf('}\n\nTable orders')), '  Indexes { (email, `lower(status)`) [unique] }\n']);

    expect(edit(text, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); })).toBe(replaced(text,
      ['  status varchar(20)\n', '  status varchar(20)\n  age INT\n']));
    expect(edit(text, canvas => addIndex(canvas, 'users', 'by_status', 'status'))).toBe(replaced(text,
      ['  Indexes { (email, `lower(status)`) [unique] }\n',
        '  Indexes {\n    (status) [name: "by_status"]\n    (email, `lower(status)`) [unique]\n  }\n']));
  });

  it('is not taken for an index on the columns in its expression', () => {
    const text = replaced(shop, ['`lower(status)`', "`status || ''`"], ['    status [name: "by_status"]\n', '    (email, status) [name: "by_both"]\n']);

    expect(edit(text, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); })).toBe(replaced(text,
      ['  status varchar(20)\n', '  status varchar(20)\n  age INT\n']));
    expect(edit(text, canvas => { tableOf(canvas, 'users').data.indexes = []; })).toBe(replaced(text,
      ['    (email, status) [name: "by_both"]\n', '']));
  });

  it('stays next to another one that differs only in its settings', () => {
    const twin = '(email, `lower(status)`) [name: "by_login_2"] // for search';
    const text = replaced(shop, [`    ${byLogin}\n`, `    ${byLogin}\n    ${twin}\n`]);

    expect(edit(text, canvas => { columnOf(canvas, 'users', 'email').name = 'mail'; })).toBe(replaced(text,
      ['email varchar(255) // login', 'mail VARCHAR(255) // login'],
      [byLogin, byLogin.replace('email', 'mail')],
      [twin, twin.replace('email', 'mail')]));
  });

  it('comes back with Undo as it was', () => {
    const canvas = dbmlToERD(shop);
    const before = structuredClone(canvas);
    removeColumn(canvas, 'users', 'email');
    const next = syncDBMLWithCanvas(shop, canvas.nodes, canvas.edges);

    expect(next).not.toBe(shop);
    expect(syncDBMLWithCanvas(next, before.nodes, before.edges)).toBe(shop);
  });

  it('puts no index on the saved canvas', () => {
    const { nodes } = dbmlToERD(shop);
    const withoutDetails = nodes.map(node => ({ ...node, data: { ...node.data, constraints: undefined, indexes: undefined } }));

    expect(applyDBMLMetadata(withoutDetails, shop).map(node => indexesOf(node.data))).toEqual([[['by_status', ['status']]], []]);
  });
});

/** An ERD as versions before BUG-173 saved it: with a unique index of this name on `email` alone. */
function savedBefore(text: string, name: string) {
  const { nodes, edges } = dbmlToERD(text);
  const { data } = tableOf({ nodes, edges }, 'users');
  data.indexes = [
    { id: 'narrow', entity_id: data.id, name, column_ids: [columnOf({ nodes, edges }, 'users', 'email').id], is_unique: true },
    ...data.indexes!.filter(index => index.name === 'by_status'),
  ];
  return {
    entities: nodes.map(node => ({ ...node.data, ...node.position })),
    relationships: edges.map(edgeToRelationship) as any[],
    dbml_source: text,
  };
}

/** The same ERD while its last change is not synced yet. */
const openDraft = ({ entities, dbml_source }: ReturnType<typeof savedBefore>) => readPendingERDCanvas({
  sync_pending: true,
  data: JSON.stringify({ nodes: entities.map(data => ({ id: data.id, type: 'entity', position: { x: data.x, y: data.y }, data })), edges: [], dbml_source }),
})!;

describe.each<[string, (file: ReturnType<typeof savedBefore>) => Pick<Canvas, 'nodes'>]>([
  ['the editor and a public link', erdCanvasFromDiagram],
  ['the pane next to a Note', diagramState],
  ['a version in History', diagramSnapshotToCanvas],
  ['a change that is not synced yet', openDraft],
])('BUG-173 an ERD saved with an index on the columns outside the expression, in %s', (_place, open) => {
  const usersIn = (file: ReturnType<typeof savedBefore>) => indexesOf(open(file).nodes.find(node => node.data.name === 'users')!.data);

  it('opens without that index, and with the others', () => {
    expect(usersIn(savedBefore(shop, 'by_login'))).toEqual([['by_status', ['status']]]);
    expect(usersIn(savedBefore(shop.replace(', name: "by_login"', ''), 'unique:email,lower(status)'))).toEqual([['by_status', ['status']]]);
  });

  it('keeps an index the user made on the same column', () => {
    expect(usersIn(savedBefore(shop, 'by_email'))).toEqual([['by_email', ['email']], ['by_status', ['status']]]);
  });

  it('keeps the index when the text does not have the line with the expression', () => {
    expect(usersIn(savedBefore(shop.replace(byLogin, 'email [unique, name: "by_login"]'), 'by_login')))
      .toEqual([['by_login', ['email']], ['by_status', ['status']]]);
  });

  it('keeps the index when the text has it too, next to the line with the expression', () => {
    expect(usersIn(savedBefore(replaced(shop, [`    ${byLogin}\n`, `    ${byLogin}\n    email [unique, name: "by_login"]\n`]), 'by_login')))
      .toEqual([['by_login', ['email']], ['by_status', ['status']]]);
  });
});

/** The canvas of this ERD after it is saved with this text and opened again. */
const reopen = ({ nodes, edges }: Pick<Canvas, 'nodes' | 'edges'>, text: string) => erdCanvasFromDiagram({
  entities: nodes.map(node => ({ ...node.data, ...node.position })),
  relationships: edges.map(edgeToRelationship) as any[],
  dbml_source: text,
});

it('BUG-173 keeps an index that the user adds under the name of the one with an expression', () => {
  const canvas = dbmlToERD(shop);
  addIndex(canvas, 'users', 'by_login', 'email');
  const text = syncDBMLWithCanvas(shop, canvas.nodes, canvas.edges);
  const { nodes, edges } = reopen(canvas, text);

  expect(text).toBe(replaced(shop, ['    status [name: "by_status"]\n', '    status [name: "by_status"]\n    (email) [name: "by_login"]\n']));
  expect(indexesOf(tableOf({ nodes, edges }, 'users').data)).toEqual([['by_status', ['status']], ['by_login', ['email']]]);
  expect(syncDBMLWithCanvas(text, nodes, edges)).toBe(text);
});

it('BUG-173 keeps the index of the same table in another schema', () => {
  const text = `${usersWith('(email, `lower(status)`) [unique, name: "x"]').replace('users', 'a.users')}${usersWith('email [unique, name: "x"]').replace('users', 'b.users')}`;
  const canvas = dbmlToERD(text);
  const { nodes, edges } = reopen(canvas, text);

  expect(syncDBMLWithCanvas(text, nodes, edges)).toBe(text);
});

it('BUG-173 writes nothing for such an ERD in the text of the user', () => {
  const { nodes, edges } = erdCanvasFromDiagram(savedBefore(shop, 'by_login'));
  expect(syncDBMLWithCanvas(shop, nodes, edges)).toBe(shop);

  tableOf({ nodes, edges }, 'orders').data.columns.push(newColumn('total'));
  expect(syncDBMLWithCanvas(shop, nodes, edges)).toBe(replaced(shop,
    ['  user_id bigint [ref: > U.id] // the buyer\n', '  user_id bigint [ref: > U.id] // the buyer\n  total INT\n']));
});
