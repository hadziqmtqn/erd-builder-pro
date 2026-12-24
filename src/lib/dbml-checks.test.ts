import { beforeAll, describe, expect, it } from 'vitest';
import { CHECKS_BLOCKS, lineBelowChecks, withChecks } from './__tests__/fixtures/checks-blocks';
import { blankDBMLChecks, readDBMLChecks } from './dbml-checks';
import { dbmlToERD, erdToDBML } from './dbml-converter';
import { loadDbmlCore } from './dbml-core';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

const checksOf = (text: string, table = 'products') => dbmlToERD(text).nodes
  .find(node => node.data.name === table)?.data.constraints
  ?.filter(constraint => constraint.kind === 'check').map(({ name, expression }) => ({ name, expression }));

const CHECKS = [{ name: 'chk_price', expression: 'price > 0' }, { name: null, expression: "stock <> '}'" }];

describe.each(CHECKS_BLOCKS)('A Checks block %s', (_form, block) => {
  it('is read with all its checks', () => {
    expect(checksOf(withChecks(block))).toEqual(CHECKS);
    expect(checksOf(withChecks(block), 'orders')).toEqual([]);
  });

  it('is read with Windows line breaks', () => {
    expect(checksOf(withChecks(block).replace(/\n/g, '\r\n'))).toEqual(CHECKS);
  });

  it('keeps the line of an error below it', () => {
    const line = lineBelowChecks(block);

    expect(() => dbmlToERD(withChecks(block, 'id unknown_type'))).toThrow(`Line ${line}: Invalid type "unknown_type"`);
    expect(() => dbmlToERD(withChecks(block, 'id BIGINT [pk,, not null]'))).toThrow(`Line ${line}: `);
  });

  it('is the same after a rewrite', () => {
    const { nodes, edges } = dbmlToERD(withChecks(block));

    expect(checksOf(erdToDBML(nodes, edges))).toEqual(CHECKS);
  });
});

describe('Checks blocks', () => {
  it.each([
    ['an alias', 'Table products as P {'],
    ['settings', 'Table products [headercolor: #3498db] {'],
    ['a schema', 'Table shop.products {'],
    ['a quoted name', 'Table "products" {'],
    ['its brace on its own line', 'Table products\n{'],
  ])('are read in a table with %s', (_form, header) => {
    expect(checksOf(`${header}\n  price INTEGER\n  Checks {\n    \`price > 0\`\n  }\n}\n`)).toEqual([{ name: null, expression: 'price > 0' }]);
  });

  it('are read as the app writes them, also with quotes, brackets and a backslash at the end', () => {
    const checks = [
      { name: "it's", expression: 'a <> `b`' },
      { name: 'say "a]b"', expression: "a <> '}' OR a = '//'" },
      { name: null, expression: 'a <> \\' },
      { name: null, expression: '[a] > 0' },
    ];
    const { nodes, edges } = dbmlToERD('Table products {\n  a TEXT\n}');
    nodes[0].data.constraints = checks.map((check, index) => ({ ...check, id: `${index}`, entity_id: nodes[0].id, kind: 'check' as const, column_ids: [] }));

    expect(checksOf(erdToDBML(nodes, edges))).toEqual(checks);
  });

  it('are not found in a comment, a note or another block', () => {
    const text = "// Checks { `a` }\nTable t {\n  a TEXT [note: 'Checks { `a` }']\n  /* Checks {\n  `a`\n  } */\n  Note: '''\n  Checks {\n    `a`\n  }\n  '''\n}\nEnum e {\n  Checks\n}";

    expect(readDBMLChecks(text).size).toBe(0);
    expect(blankDBMLChecks(text)).toBe(text);
  });

  it('are left for the parser to report when the line with the closing brace holds something else', () => {
    for (const block of ['Checks { price > 0 }', 'Checks {\n    price > 0 }', 'Checks { `price > 0` oops }']) {
      const text = withChecks(`  ${block}`);

      expect(blankDBMLChecks(text), block).toBe(text);
      expect(() => dbmlToERD(text), block).toThrow('Line 4: ');
    }
  });
});
