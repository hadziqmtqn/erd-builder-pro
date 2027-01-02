import { beforeAll, describe, expect, it, vi } from 'vitest';
import { addTable, newColumn, replaced, sales, tableOf, type Canvas } from './__tests__/fixtures/canvas-edits';
import { syncDBMLWithCanvas } from './dbml-canvas-sync';
import { dbmlToERD, erdToDBML } from './dbml-converter';
import { loadDbmlCore } from './dbml-core';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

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

  it('is repaired when an older version wrote a comment with a backslash at the end (BUG-146)', () => {
    const readable = "// written by hand\nTable files {\n  path TEXT [note: '''C:\\\\dir\\\\'''] // on the server\n}\n\nTableGroup all {\n  files\n}\n";
    const { nodes, edges } = dbmlToERD(readable);

    expect(syncDBMLWithCanvas(readable.replace("'''C:\\\\dir\\\\'''", "'C:\\dir\\'"), nodes, edges)).toBe(readable);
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
