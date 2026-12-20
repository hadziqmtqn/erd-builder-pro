import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CalendarPicker } from './CalendarPicker';

const render = (date?: string) =>
  renderToStaticMarkup(createElement(CalendarPicker, { date, onSelect: () => {}, onDelete: () => {} }));

describe('BUG-131 Notes date picker', () => {
  it('picks the month and year with native selects, which the browser draws above the popover', () => {
    const html = render('2026-03-15T00:00:00.000Z');
    const selects = html.match(/<select[^>]*>/g) ?? [];
    expect(selects).toHaveLength(2);
    expect(html).not.toContain('data-slot="select-trigger"');
  });

  it('offers fifty years back and forty-nine ahead, starting at the selected month', () => {
    const html = render('2026-03-15T00:00:00.000Z');
    const thisYear = new Date().getFullYear();
    expect(html).toContain(`<option value="${thisYear - 50}">`);
    expect(html).toContain(`<option value="${thisYear + 49}">`);
    expect(html).not.toContain(`<option value="${thisYear + 50}">`);
    expect(html).toMatch(/<option value="2026" selected="">/);
    expect(html).toMatch(/<option value="2" selected="">/);
  });
});
