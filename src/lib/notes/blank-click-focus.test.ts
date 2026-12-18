import { describe, expect, it } from 'vitest';
import { blankClickFocusPoint, isBlankAreaClick } from './blank-click-focus';

// A small stand-in tree: page > wrap > editor > line, with a menu button beside wrap.
type FakeNode = { children: FakeNode[]; contains: (other: unknown) => boolean };
const node = (...children: FakeNode[]): FakeNode => {
  const self: FakeNode = { children, contains: other => other === self || children.some(child => child.contains(other)) };
  return self;
};
const line = node();
const editor = node(line);
const wrap = node(editor);
const menu = node();
const page = node(wrap, menu);
const as = (value: FakeNode) => value as unknown as Node;

describe('BUG-110 a click on the empty part of a note page focuses the editor', () => {
  it('treats the page and the wrappers around the editor as blank area', () => {
    expect(isBlankAreaClick(as(page), as(editor))).toBe(true);
    expect(isBlankAreaClick(as(wrap), as(editor))).toBe(true);
  });

  it('leaves clicks on the editor, its text and other controls alone', () => {
    expect(isBlankAreaClick(as(editor), as(editor))).toBe(false);
    expect(isBlankAreaClick(as(line), as(editor))).toBe(false);
    expect(isBlankAreaClick(as(menu), as(editor))).toBe(false);
    expect(isBlankAreaClick(null, as(editor))).toBe(false);
  });

  const rect = { left: 100, right: 500, top: 200, bottom: 232 };

  it('puts the cursor after the text for a click below it', () => {
    expect(blankClickFocusPoint(rect, 300, 600)).toBe('end');
    expect(blankClickFocusPoint(rect, 300, 232)).toBe('end');
  });

  it('puts the cursor before the text for a click above it', () => {
    expect(blankClickFocusPoint(rect, 300, 150)).toBe('start');
  });

  it('puts the cursor on the clicked line for a click beside it', () => {
    expect(blankClickFocusPoint(rect, 40, 210)).toEqual({ left: 101, top: 210 });
    expect(blankClickFocusPoint(rect, 900, 210)).toEqual({ left: 499, top: 210 });
    expect(blankClickFocusPoint(rect, 300, 210)).toEqual({ left: 300, top: 210 });
  });
});
