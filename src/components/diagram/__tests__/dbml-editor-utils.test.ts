import { describe, expect, it } from 'vitest';
import { isStructurallyComplete } from '../dbml-editor-utils';

const table = (...lines: string[]) => ['Table brackets {', '  id BIGINT [pk, not null]', ...lines, '}'].join('\n');

describe('isStructurallyComplete', () => {
  it.each([
    ['a string', table("  opener VARCHAR(5) [default: '{']")],
    ['a string with an escaped quote', table("  opener VARCHAR(5) [note: 'it\\'s a }']")],
    ['a multi-line note', table("  Note: '''", "  it's a {", "  '''")],
    ['a comment with a line break', table("  opener VARCHAR(5) [note: 'first {", "second line here']")],
    ['a comment with a backslash before a quote', table("  opener VARCHAR(5) [note: 'C:\\\\' {']")],
    ['a comment that ends with a backslash', table("  opener VARCHAR(5) [note: '''{ C:\\\\''']")],
    ['an expression', table("  opener VARCHAR(5) [default: `'{'::text`]")],
    ['a check with an escaped backtick', table('  Checks {', '    `opener <> \\`{\\``', '  }')],
    ['a quoted name', 'Table "a{b" {\n  id BIGINT [pk]\n}'],
    ['a line comment', `// don't count {\n${table()}`],
    ['a block comment', `/* don't\ncount } */\n${table()}`],
  ])('does not count a brace inside %s', (_place, text) => {
    expect(isStructurallyComplete(text)).toBe(true);
  });

  it('is false while a block is open, also when a string holds the missing brace', () => {
    expect(isStructurallyComplete('Table brackets {\n  id BIGINT [pk]')).toBe(false);
    expect(isStructurallyComplete("Table brackets {\n  closer VARCHAR(5) [default: '}']")).toBe(false);
  });

  it('counts the lines after a quote that was left open', () => {
    expect(isStructurallyComplete(`${table("  a VARCHAR [note: 'open]")}\n${table('  Indexes {', "    (id) [name: 'x']", '  }')}`)).toBe(true);
    expect(isStructurallyComplete(`${table("  a VARCHAR [note: 'open]")}\n// The users' notes`)).toBe(true);
  });
});
