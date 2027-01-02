import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Diagnostic } from '@codemirror/lint';
import { EditorState } from '@codemirror/state';
import { loadDbmlCore } from '@/lib/dbml-core';
import { erdToDBML } from '@/lib/dbml-converter';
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

describe('DBML linter around a value with a line break', () => {
  it.each([
    'first line\nsecond line here\nRef: orders.id > users.id',
    'first {\nC:\\dir\\',
  ])('accepts the comment %j as the app writes it', async comment => {
    const written = erdToDBML([{
      id: 'products',
      data: { name: 'products', comment, columns: [{ id: 'id', name: 'id', type: 'BIGINT', is_pk: true, comment }] },
    }] as any, []);

    expect(await underlined(written)).toEqual([]);
  });

  it.each([
    ['a type', 'price unknown_type', ['5:9 unknown_type']],
    ['a relation', 'price INT [ref: > prices.id]', ['5:21 prices', '5:14 r']],
    ['an enum name', 'state product_state', ['5:9 product_state']],
    ['the syntax', 'price INT [pk,, not null]', ['5:17 ,']],
  ])('marks an error in %s after it where it is', async (_place, column, marks) => {
    expect(await underlined(`Table products {
  id BIGINT [pk, note: 'first
second line here
']
  ${column}
}

Enum product_state {
  active
}`)).toEqual(marks);
  });
});

it('marks braces in the wrong order', async () => {
  expect(await underlined('Table products }\n  id BIGINT [pk]\n{')).not.toEqual([]);
});

it('marks an error after an empty Indexes block where it is', async () => {
  expect(await underlined(`Table products {
  id BIGINT [pk]

  Indexes {
  }
}

Table orders {
  id BIGINT [pk,, not null]
}`)).toEqual(['9:17 ,']);
});

it('marks errors after a check of three lines where they are', async () => {
  expect(await underlined(`Table products {
  id BIGINT [pk]
  Checks {
    \`status IN (
      'paid'
    )\`
  }
}

Table orders {
  id BIGINT [pk,, not null]
  total unknown_type
}`)).toEqual(['12:9 unknown_type', '11:17 ,']);
});
