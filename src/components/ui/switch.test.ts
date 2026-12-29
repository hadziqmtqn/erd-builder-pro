import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Switch } from './switch';

/** The class without its variant, when that variant matches an attribute the element really has. A span is never `:disabled`. */
function applied(name: string, attributes: string): string[] {
  const [, variant, utility] = name.match(/^(disabled|data-\[?[\w-]+(?:=[\w-]+\])?):(.+)$/) ?? [];
  if (!variant) return [name];
  const [, key, value = ''] = variant.match(/^data-\[?([\w-]+)(?:=([\w-]+)\])?$/) ?? [];
  return key && attributes.includes(` data-${key}="${value}"`) ? [utility] : [];
}

/** The classes that take effect on the track and on the thumb. */
function look(props: ComponentProps<typeof Switch>) {
  const [track, thumb] = [...renderToStaticMarkup(createElement(Switch, props)).matchAll(/<span([^>]*)>/g)]
    .map(([, attributes]) => attributes.match(/class="([^"]*)"/)![1].split(' ').flatMap(name => applied(name, attributes)));
  return { track, thumb, position: thumb.find(name => name.startsWith('translate-x-')) };
}

describe('DATA-010 switch', () => {
  it('fills the track and moves the thumb when it is on', () => {
    const on = look({ checked: true });
    const off = look({ checked: false });
    expect(on.track).toContain('bg-primary');
    expect(off.track).not.toContain('bg-primary');
    expect(on.position).toBeDefined();
    expect(on.position).not.toBe(off.position);
  });

  it('is dimmed only while it cannot be used', () => {
    expect(look({ checked: true, disabled: true }).track).toContain('opacity-50');
    expect(look({ checked: true }).track).not.toContain('opacity-50');
  });
});
