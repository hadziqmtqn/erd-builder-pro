import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Checkbox } from './checkbox';

/** The classes that take effect on the box. A class with a variant counts only when the box has that attribute, and then it wins over a plain one. A span is never `:disabled`. */
function look(props: ComponentProps<typeof Checkbox>) {
  const [, attributes] = renderToStaticMarkup(createElement(Checkbox, props)).match(/<span([^>]*role="checkbox"[^>]*)>/)!;
  const plain: string[] = [];
  const matched: string[] = [];
  for (const name of attributes.match(/class="([^"]*)"/)![1].split(' ')) {
    const [, variant, utility] = name.match(/^([\w-]+):(.+)$/) ?? [];
    if (!variant) plain.push(name);
    else if (variant.startsWith('data-') && attributes.includes(` ${variant}=""`)) matched.push(utility);
  }
  const classes = [...plain, ...matched];
  return { classes, border: classes.filter(name => /^border-[a-z]/.test(name)).at(-1) };
}

describe('BUG-219 checkbox', () => {
  it('has a border that is easy to see while it is empty', () => {
    expect(look({ checked: false }).border).toBe('border-muted-foreground');
    expect(look({ checked: false, className: 'border-border' }).border).toBe('border-muted-foreground');
  });

  it('is filled when it is checked or partly checked', () => {
    for (const props of [{ checked: true }, { checked: false, indeterminate: true }]) {
      expect(look(props).border).toBe('border-primary');
      expect(look(props).classes).toContain('bg-primary');
    }
    expect(look({ checked: false }).classes).not.toContain('bg-primary');
  });

  it('is dimmed only while it cannot be used', () => {
    for (const checked of [true, false]) {
      expect(look({ checked, disabled: true }).classes).toEqual(expect.arrayContaining(['opacity-50', 'cursor-not-allowed']));
      expect(look({ checked }).classes).not.toContain('opacity-50');
    }
  });
});
