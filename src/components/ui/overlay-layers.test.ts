import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Base UI renders a nested portal inside its parent's portal node, so a Select
 * opened from a popover (the Notes date picker, BUG-131) competes with the
 * popover's positioner in one stacking context. These tests keep the order.
 */
function zIndexOf(file: string, element: string): number {
  const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
  const start = source.indexOf(`<${element}`);
  expect(start, `${element} in ${file}`).toBeGreaterThanOrEqual(0);
  const className = source.slice(start).match(/className=(?:\{cn\(\s*)?"([^"]*)"/)?.[1] ?? '';
  const match = className.match(/(?:^|\s)z-(?:\[(\d+)\]|(\d+))(?:\s|$)/);
  expect(match, `z-index class on ${element} in ${file}`).not.toBeNull();
  return Number(match![1] ?? match![2]);
}

describe('overlay layers', () => {
  const dialog = zIndexOf('dialog.tsx', 'DialogPrimitive.Popup');
  const popover = zIndexOf('popover.tsx', 'PopoverPrimitive.Positioner');
  const select = zIndexOf('select.tsx', 'SelectPrimitive.Positioner');
  const tooltip = zIndexOf('tooltip.tsx', 'TooltipPrimitive.Positioner');
  const alertDialog = zIndexOf('alert-dialog.tsx', 'AlertDialogPrimitive.Popup');

  it('opens a Select list in front of the popover that contains it', () => {
    expect(select).toBeGreaterThan(popover);
  });

  it('keeps a Select list in front of dialogs', () => {
    expect(select).toBeGreaterThan(dialog);
  });

  it('keeps tooltips and alert dialogs in front of a Select list', () => {
    expect(tooltip).toBeGreaterThan(select);
    expect(alertDialog).toBeGreaterThan(select);
  });
});
