import { beforeAll, describe, expect, it } from 'vitest';
import { columnOf, newColumn, removeTable, replaced, sales, tableOf, type Canvas } from './__tests__/fixtures/canvas-edits';
import { syncDBMLWithCanvas } from './dbml-canvas-sync';
import { dbmlToERD } from './dbml-converter';
import { loadDbmlCore } from './dbml-core';

// The parser is ~15 MB; loading it in parallel test workers can exceed the 10 s hook default.
beforeAll(() => loadDbmlCore(), 60_000);

describe('DBML text after Undo', () => {
  /** The texts while the changes are made one by one, and then the text after Undo of each number of changes. */
  function undo(text: string, ...changes: ((canvas: Canvas) => void)[]) {
    const canvases: Canvas[] = [dbmlToERD(text)];
    const texts = [text];
    for (const change of changes) {
      const next = structuredClone(canvases.at(-1)!);
      change(next);
      canvases.push(next);
      texts.push(syncDBMLWithCanvas(texts.at(-1)!, next.nodes, next.edges));
    }
    return { texts, back: (count: number, from = texts.at(-1)!) => {
      const { nodes, edges } = canvases.at(-1 - count)!;
      return syncDBMLWithCanvas(from, nodes, edges);
    } };
  }

  it('has the comments of a deleted table again', () => {
    const { texts, back } = undo(sales,
      canvas => { canvas.edges = []; },
      canvas => removeTable(canvas, 'orders'),
      canvas => { columnOf(canvas, 'users', 'id').type = 'BIGINT'; });

    expect(texts.at(-1)).not.toContain('// reports');
    expect(back(1)).toBe(texts[2]);
    expect(back(2)).toBe(texts[1]);
    expect(back(3)).toBe(sales);
    expect(back(3, back(1))).toBe(sales);
  });

  it('has the names of a deleted table again as the user spelled them', () => {
    const text = 'Table Users {\n  Id int [pk]\n}\n\n// orders\nTable Orders {\n  Id int [pk] // never reused\n  Status Orders_Status\n}\n\nEnum Orders_Status {\n  Open\n}\n';

    expect(undo(text, canvas => removeTable(canvas, 'orders')).back(1)).toBe(text);
  });

  it('has the index of a deleted column again, and never one on the columns that were left (BUG-171)', () => {
    const { texts, back } = undo(sales, canvas => {
      const { data } = tableOf(canvas, 'orders');
      data.columns = data.columns.filter(column => column.name !== 'status');
    });

    expect(texts[1]).toContain('user_id int [ref: > U.id] // the buyer');
    expect(texts[1]).not.toContain('by_user');
    expect(back(1)).toBe(sales);
  });

  it('has the comments again while two new columns still have the same name', () => {
    const { texts, back } = undo(sales,
      canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('new_column'), { ...newColumn('new_column'), id: 'second' }); },
      canvas => removeTable(canvas, 'orders'));

    expect(back(1)).toBe(texts[1]);
    expect(back(2, back(1))).toBe(sales);
  });

  it('is the same after a change that was taken back by hand', () => {
    const text = 'Table orders {\n  id int [pk]\n  status   orders_status // paid?\n}\n\nEnum orders_status {\n  open\n}\n';
    const { texts, back } = undo(text,
      canvas => { columnOf(canvas, 'orders', 'id').type = 'BIGINT'; },
      canvas => { columnOf(canvas, 'orders', 'id').type = 'INT'; },
      canvas => { tableOf(canvas, 'orders').data.name = 'checkouts'; });

    expect(texts[2]).toBe(text);
    expect(back(2)).toBe(texts[1]);
  });

  it('keeps what the user wrote after the change', () => {
    const { texts, back } = undo(sales, canvas => { tableOf(canvas, 'users').data.columns.push(newColumn('age')); });
    const typed = replaced(texts[1], ['// the end', '// the very end']);

    expect(back(1, typed)).toBe(replaced(sales, ['// the end', '// the very end']));
  });

  it('does not come back for a canvas that differs only in capitals', () => {
    const { texts } = undo(sales, canvas => { columnOf(canvas, 'users', 'email').default_value = "'x'"; });
    const canvas: Canvas = dbmlToERD(sales);
    columnOf(canvas, 'users', 'email').default_value = "'A // B {'";

    expect(syncDBMLWithCanvas(texts[1], canvas.nodes, canvas.edges)).toContain("'A // B {'");
  });
});
