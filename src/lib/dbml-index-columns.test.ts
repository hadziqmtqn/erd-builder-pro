import { beforeAll, describe, expect, it } from 'vitest';
import { dbmlToERD } from './dbml-converter';
import { loadDbmlCore } from './dbml-core';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const CHECKS = `  Checks {
    \`price > 0\` [name: 'chk_price']
  }
`;

const columnsIn = (indexes: string, checks = '') => dbmlToERD(`Table products {
  id bigint [pk]
  code varchar(20) [note: 'Printed on the box']
  price decimal(10,2) [default: 0.00]
  status enum('new','sold') [default: 'new']
${checks}${indexes}
}`).nodes[0].data.columns.map(({ name, type, max_length, numeric_precision, numeric_scale, enum_values, default_value, comment }) => (
  { name, type, max_length, numeric_precision, numeric_scale, enum_values, default_value, comment }));

const INDEXES: [string, string][] = [
  ['with settings', `  Indexes {
    code [unique]
    price [name: 'products_price_idx', type: btree]
    status [note: 'For the shop']
  }`],
  ['with Windows line breaks', '  Indexes {\r\n    code [unique]\r\n    price [unique]\r\n  }'],
  ['with a quoted name', `  Indexes {
    "code" [unique]
  }`],
  ['below an index in parentheses', `  Indexes {
    (code, price) [name: 'products_code_price_idx']
    code [unique]
  }`],
  ['below an expression with a brace', `  Indexes {
    (\`status || '}'\`) [name: 'products_status_idx']
    code [unique]
  }`],
  ['with the opening brace on its own line', `  indexes
  {
    code [unique]
  }`],
  ['with a comment behind the opening brace', `  Indexes { // for search
    code [unique]
  }`],
  ['with the closing brace behind the last index', `  Indexes {
    code [unique] }`],
  ['on one line', '  Indexes { code [unique] }'],
];

describe.each(INDEXES)('An index without parentheses, %s', (_form, indexes) => {
  it.each([['', ''], [' below a Checks block', CHECKS]])('keeps the details of its column%s', (_place, checks) => {
    expect(columnsIn(indexes, checks)).toEqual(columnsIn(''));
  });
});

it('reads a column that is named like the Indexes block', () => {
  const { columns } = dbmlToERD(`Table shelves {
  indexes varchar(30)
  code varchar(20)
  Indexes {
    indexes [unique]
  }
}`).nodes[0].data;

  expect(columns.map(column => [column.name, column.max_length])).toEqual([['indexes', 30], ['code', 20]]);
});
