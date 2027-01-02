import { beforeAll, describe, expect, it } from 'vitest';
import { loadDbmlCore } from '@/lib/dbml-core';
import { blankDBMLChecks } from '../dbml-checks';
import { dbmlToERD, erdToDBML } from '../dbml-converter';
import { hideDBMLLineBreaks } from '../dbml-line-breaks';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

interface Values {
  columnComment?: string;
  tableComment?: string;
  expression?: string;
  defaultValue?: string;
}

const CHECK = { kind: 'check', name: 'chk_id', column_ids: [], expression: 'id > 0' };

/** Writes and reads `products`, with the values between parts that must survive, and `orders` that points to it. */
function roundTrip({ columnComment, tableComment, expression, defaultValue }: Values) {
  const nodes = [
    {
      id: 'products',
      data: {
        name: 'products',
        comment: tableComment,
        columns: [
          { id: 'products.id', name: 'id', type: 'BIGINT', is_pk: true, is_nullable: false },
          { id: 'products.second', name: 'second', type: 'TEXT', is_nullable: true, comment: columnComment, default_value: defaultValue },
          { id: 'products.price', name: 'price', type: 'DECIMAL', numeric_precision: 10, numeric_scale: 2, is_nullable: false, comment: 'In cents' },
        ],
        constraints: expression === undefined ? [CHECK] : [{ ...CHECK, name: 'chk_value', expression }, CHECK],
      },
    },
    { id: 'orders', data: { name: 'orders', columns: [{ id: 'orders.product_id', name: 'product_id', type: 'BIGINT', is_nullable: false }] } },
  ] as any;
  const edges = [{ id: 'e', source: 'orders', target: 'products', sourceHandle: 'col-orders.product_id-source', targetHandle: 'col-products.id-target' }] as any;

  const read = dbmlToERD(erdToDBML(nodes, edges));
  const products = read.nodes.find(node => node.data.name === 'products')!.data;
  expect(read.nodes.map(node => node.data.name).sort()).toEqual(['orders', 'products']);
  expect(read.edges).toHaveLength(1);
  expect(products.columns.map(column => column.name)).toEqual(['id', 'second', 'price']);
  expect(products.columns[2]).toMatchObject({ comment: 'In cents', numeric_precision: 10, numeric_scale: 2 });
  expect(products.constraints).toContainEqual(expect.objectContaining({ name: 'chk_id', expression: 'id > 0' }));
  return products;
}

const COMMENTS = [
  'first line\nsecond line here',
  'first\nsecond',
  'Windows line\r\nsecond line here',
  '\n  indented\n\n\n    more\nlast\n',
  "it's\nbob's \"turn\"",
  'total\namount DECIMAL(10,2)\nend',
  'closing\n}\nopening {',
  'see\n// not a comment\nhttps://example.com/a',
  'Price\nRef: JIRA-123',
  'Price\nTable users {',
  'Price\nEnum status {\npaid\n}',
  'Price\nIndexes {\n}\nend',
  'Price\nChecks {\nend',
  'default: `a\\`b`, see docs',
];

// The parser takes the spaces in front of such a comment away, so none starts with one.
const COMMENTS_WITH_A_BACKSLASH = [
  'C:\\dir\\',
  '\\',
  '\\\\server\\share\\',
  'two \\\\',
  "it's \\' and ''' in C:\\",
  'first line\n  C:\\dir\\',
  'C:\\\nclosing }\nopening {\\',
];

describe('DBML comments that end with a backslash', () => {
  it.each(COMMENTS_WITH_A_BACKSLASH)('are kept on a column and on a table: %j', comment => {
    const products = roundTrip({ columnComment: comment, tableComment: comment });

    expect(products.columns[1].comment).toBe(comment);
    expect(products.comment).toBe(comment);
  });
});

describe('DBML values with a line break', () => {
  it.each(COMMENTS)('keeps the column comment %j', comment => {
    expect(roundTrip({ columnComment: comment }).columns[1].comment).toBe(comment);
  });

  it.each(COMMENTS)('keeps the table comment %j', comment => {
    expect(roundTrip({ tableComment: comment }).comment).toBe(comment);
  });

  it.each([
    'price > 0\nAND price < 10',
    "status IN (\n  'paid',\n  'open'\n)",
    '`price` > 0\nAND `price` < 10',
    'price > 0 /*\n}\n*/ AND price < 10',
  ])('keeps the check %j', expression => {
    expect(roundTrip({ expression }).constraints).toContainEqual(expect.objectContaining({ name: 'chk_value', expression }));
  });

  it('keeps a default', () => {
    expect(roundTrip({ defaultValue: "'first line\nsecond line here'" }).columns[1].default_value).toBe("'first line\nsecond line here'");
  });

  it('reads a column as before when its comment has the line break of Windows', () => {
    const { nodes } = dbmlToERD("Table products {\r\n  price DECIMAL(10,2) [default: 0.00, note: 'In cents\r\nbefore tax']\r\n  state ENUM('paid', 'open') [note: 'first\r\nsecond']\r\n}");

    expect(nodes[0].data.columns).toMatchObject([
      { name: 'price', default_value: '0.00', numeric_precision: 10, numeric_scale: 2, comment: 'In cents\r\nbefore tax' },
      { name: 'state', type: 'ENUM', enum_values: 'paid, open', comment: 'first\r\nsecond' },
    ]);
  });

  it('reads hand-written notes and comments the way DBML defines them', () => {
    const { nodes } = dbmlToERD(`// The shop's products
Table products {
  id BIGINT [pk, note: '''
    First line
      second line here
  ''']
  /* The product's
     name TEXT */
  name TEXT [note: "First line
second line here"]
  Note: 'First line
second line here'// see orders
}`);

    expect(nodes[0].data.columns.map(column => column.comment)).toEqual(['First line\n  second line here', 'First line\nsecond line here']);
    expect(nodes[0].data.comment).toBe('First line\nsecond line here');
  });

  it.each([
    ['a column type', 'name unknown_type', new Error('Line 5: Invalid type "unknown_type" in table "users" column "name"')],
    ['an enum name', 'state user_state', new Error('Line 5: Enum type "user_state" in "users.state" must be named "users_state"')],
    ['the syntax', 'name TEXT [pk,, not null]', /^Line 5: Expected/],
  ])('reports an error in %s after it on the line where it is', (_place, column, message) => {
    const dbml = `Table users {
  id BIGINT [pk, note: 'first
second line here
']
  ${column}
}

Enum user_state {
  active
}`;

    expect(() => dbmlToERD(dbml)).toThrow(message);
  });
});

it('reports an error after a check of three lines on the line where it is', () => {
  expect(() => dbmlToERD(`Table products {
  id BIGINT [pk]
  Checks {
    \`status IN (
      'paid'
    )\`
  }
}

Table orders {
  id BIGINT [pk]
  total unknown_type
}`)).toThrow(new Error('Line 12: Invalid type "unknown_type" in table "orders" column "total"'));
});

describe('DBML with a quote left open', () => {
  // The drawer applies the text while someone types in it.
  const withCheck = (check: string, comment = '') => `Table products {
  id BIGINT [pk]
  Checks {
    ${check}
  }
}

Table orders {
  id BIGINT [pk, note: ' an order']
  state TEXT [default: 'open']
  Indexes {
    (id) [unique]
  }
}
${comment}`;

  it.each([
    ['a check name', "`id > 0` [name: 'chk_id]", ''],
    ['a check name and one quote in a comment', "`id > 0` [name: 'chk_id]", "// The shop's orders"],
  ])('is reported instead of losing the table after %s', (_place, check, comment) => {
    expect(() => dbmlToERD(withCheck(check, comment))).toThrow('Line 3: ');
  });

  it('keeps the table after a check', () => {
    const { nodes } = dbmlToERD(withCheck("`id > 0 [name: 'chk_id']"));

    expect(nodes.map(node => node.data.name).sort()).toEqual(['orders', 'products']);
  });

  it('does not search the whole text again at every value in a Checks block', () => {
    const dbml = `Table products {\n  Checks {\n${"'a\nb' ".repeat(8_000)}\n  }\n}`;
    const startedAt = performance.now();

    blankDBMLChecks(dbml);
    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });

  it.each([
    ['a comment', 'Table products {\n', '/* a\n'],
    ['an expression', 'Table products {\n  id BIGINT [default: `', '\\`a\n'],
  ])('does not search a long text again at every quote after %s', (_place, start, rest) => {
    const dbml = start + rest.repeat(40_000);
    const startedAt = performance.now();

    expect(hideDBMLLineBreaks(dbml)).toBe(dbml);
    expect(performance.now() - startedAt).toBeLessThan(500);
  });
});
