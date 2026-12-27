import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Diagnostic } from '@codemirror/lint';
import { EditorState } from '@codemirror/state';
import { erdToDBML } from '@/lib/dbml-converter';
import { loadDbmlCore } from '@/lib/dbml-core';
import { CHECKS_BLOCKS, lineBelowChecks, withChecks } from '@/lib/__tests__/fixtures/checks-blocks';
import { createDBMLLinter } from '../DBMLEditorLinter';

// There is no DOM here to run an editor in, so the tests call the function the extension would run.
vi.mock('@codemirror/lint', () => ({ linter: (source: unknown) => source }));

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

/** What the editor underlines, as `line:column text`. */
async function underlined(text: string) {
  const state = EditorState.create({ doc: text });
  const lint = createDBMLLinter() as unknown as (view: { state: EditorState }) => Promise<Diagnostic[]>;
  return (await lint({ state })).map(({ from, to }) => {
    const line = state.doc.lineAt(from);
    return `${line.number}:${from - line.from + 1} ${state.sliceDoc(from, to)}`;
  });
}

const PRODUCTS = `Table products {
  id BIGINT [pk, not null]
  Checks {
    \`price > 0\` [name: 'chk_price']
  }
}
`;

describe('DBML linter', () => {
  it('accepts the Checks block that the app writes', async () => {
    const written = erdToDBML([{
      id: 'products',
      data: {
        name: 'products',
        columns: [{ id: 'id', name: 'id', type: 'BIGINT', is_pk: true, is_nullable: false }],
        constraints: [{ id: 'chk', kind: 'check', name: 'chk_price', column_ids: [], expression: 'price > 0' }],
      },
    }] as any, []);

    expect(written).toBe(PRODUCTS);
    expect(await underlined(written)).toEqual([]);
  });

  it('marks an enum without the name of its column, and accepts one with a number behind that name (BUG-177)', async () => {
    const text = (name: string) => `Table order_item {\n  id BIGINT [pk]\n  status ${name}\n}\n\nEnum ${name} {\n  sent\n}`;

    expect(await underlined(text('order_item_status_2'))).toEqual([]);
    expect(await underlined(text('item_status_2'))).toEqual(['3:10 item_status_2']);
  });

  it('marks a syntax error after a Checks block where it is', async () => {
    expect(await underlined(`${PRODUCTS}\nTable orders {\n  id BIGINT [pk,, not null]\n}`)).toEqual(['9:17 ,']);
  });

  it('marks a syntax error while a default holds a brace', async () => {
    expect(await underlined("Table brackets {\n  opener VARCHAR(5) [default: '{']\n  id BIGINT [pk,, not null]\n}")).toEqual(['3:17 ,']);
  });

  it.each(CHECKS_BLOCKS)('reads a Checks block %s as the converter does', async (_form, block) => {
    const line = lineBelowChecks(block);

    expect(await underlined(withChecks(block))).toEqual([]);
    expect(await underlined(withChecks(block, 'id BIGINT [pk,, not null]'))).toEqual([`${line}:17 ,`]);
    expect(await underlined(withChecks(block, 'id unknown_type'))).toContain(`${line}:6 unknown_type`);
  });

  it.each([
    'Checks { id > 0 }',
    'Checks {\n    id > 0 }',
  ])('marks a Checks block that the converter cannot read: %j', async block => {
    expect(await underlined(`Table products {\n  id BIGINT [pk]\n  ${block}\n}`)).toEqual(['3:10 {']);
  });
});
