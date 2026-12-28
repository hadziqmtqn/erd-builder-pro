import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Calendar } from '@/components/ui/calendar';
import { RecordFieldEditor } from './RecordFieldEditor';
import type { createColumnHelpers } from './data-viewer-utils';

const columnHelpers = {
  enumValues: () => [],
  isBooleanColumn: () => false,
  isDateColumn: (column: string) => column === 'due_date',
  isDateTimeColumn: () => false,
  isEnumColumn: () => false,
  isLongColumn: () => false,
  isNumericColumn: () => false,
  isReadOnlyColumn: () => false,
} as unknown as ReturnType<typeof createColumnHelpers>;

function findCalendar(node: ReactNode): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const calendar = findCalendar(child);
      if (calendar) return calendar;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (node.type === Calendar) return node;
  return findCalendar((node.props as { children?: ReactNode }).children);
}

const renderEditor = (date = `${new Date().getFullYear()}-03-15`) => RecordFieldEditor({
  column: 'due_date',
  columnHelpers,
  datePickerOpenColumn: 'due_date',
  draftRow: { due_date: date },
  fkOptionsByColumn: {},
  foreignKeyByColumn: new Map(),
  selectedRow: { due_date: date },
  setDatePickerOpenColumn: () => {},
  setDraftRow: () => {},
});

describe('BUG-136 DB Client date picker', () => {
  it('offers the same fifty years back and forty-nine ahead as the Notes date picker', () => {
    const calendar = findCalendar(renderEditor());
    expect(calendar).not.toBeNull();
    if (!calendar) throw new Error('RecordFieldEditor did not render a calendar');

    const thisYear = new Date().getFullYear();
    const props = calendar.props as { startMonth?: Date; endMonth?: Date };
    expect(props.startMonth).toEqual(new Date(thisYear - 50, 0));
    expect(props.endMonth).toEqual(new Date(thisYear + 49, 11));

    const html = renderToStaticMarkup(calendar);
    expect(html).toContain(`<option value="${thisYear - 50}">`);
    expect(html).toContain(`<option value="${thisYear + 49}">`);
    expect(html).not.toContain(`<option value="${thisYear + 50}">`);
  });

  it('keeps the next-month arrow enabled in December of the current year', () => {
    const thisYear = new Date().getFullYear();
    const calendar = findCalendar(renderEditor(`${thisYear}-12-15`));
    expect(calendar).not.toBeNull();
    if (!calendar) throw new Error('RecordFieldEditor did not render a calendar');

    const html = renderToStaticMarkup(calendar);
    const nextButton = html.match(/<button[^>]*aria-label="Go to the Next Month"[^>]*>/)?.[0];
    expect(nextButton).toBeDefined();
    expect(nextButton).not.toContain('aria-disabled="true"');
  });
});
