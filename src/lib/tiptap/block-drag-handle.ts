import type { Editor } from '@tiptap/core';
import type { Middleware } from '@floating-ui/dom';
import DragHandle from '@tiptap/extension-drag-handle';

/** Height of `.tiptap-block-drag-handle` in src/index.css. */
export const DRAG_HANDLE_SIZE = 24;

/**
 * How far to move the handle down from the block's top edge so that its centre meets the centre of the block's first
 * line. `lineTop` and `lineHeight` describe that line in the same coordinates as `blockTop`.
 */
export function firstLineOffset(blockTop: number, lineTop: number, lineHeight: number, handleSize = DRAG_HANDLE_SIZE): number {
  return lineTop - blockTop + (lineHeight - handleSize) / 2;
}

/** The line box of an empty block: below its top padding and border, one computed line-height tall. */
export function emptyBlockLine(
  style: Pick<CSSStyleDeclaration, 'paddingTop' | 'borderTopWidth' | 'lineHeight' | 'fontSize'>,
): { top: number; height: number } {
  const lineHeight = parseFloat(style.lineHeight);
  return {
    top: (parseFloat(style.paddingTop) || 0) + (parseFloat(style.borderTopWidth) || 0),
    height: Number.isFinite(lineHeight) ? lineHeight : (parseFloat(style.fontSize) || 16) * 1.2,
  };
}

function firstTextRect(block: HTMLElement): DOMRect | null {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: node => (node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const text = walker.nextNode() as Text | null;
  if (!text) return null;
  const start = text.textContent!.search(/\S/);
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, start + 1);
  return range.getClientRects()[0] ?? null;
}

function measureFirstLineOffset(block: HTMLElement): number {
  const blockTop = block.getBoundingClientRect().top;
  const textRect = firstTextRect(block);
  if (textRect) return firstLineOffset(blockTop, textRect.top, textRect.height);
  const line = emptyBlockLine(getComputedStyle(block));
  return firstLineOffset(0, line.top, line.height);
}

/**
 * The Notes block drag handle (BUG-133). The extension places it with `left-start`, so its top met the block's top edge
 * and it sat above the text of tall lines such as headings. `onNodeChange` runs before every placement, so it measures
 * the hovered block's first line and a middleware moves the handle down to centre on it.
 */
export function createBlockDragHandle() {
  let offsetY = 0;
  const firstLine: Middleware = { name: 'firstLine', fn: ({ x, y }) => ({ x, y: y + offsetY }) };

  return DragHandle.configure({
    render: () => {
      const element = document.createElement('div');
      element.className = 'tiptap-block-drag-handle';
      element.setAttribute('aria-label', 'Drag block');
      element.setAttribute('title', 'Drag to move block');
      element.textContent = '⋮⋮';
      // The extension shows the handle only after placing it next to a hovered block; until then it would sit, visible
      // and unplaced, in the editor's top-left corner.
      element.style.visibility = 'hidden';
      return element;
    },
    computePositionConfig: { middleware: [firstLine] },
    onNodeChange: (options: { editor: Editor }) => {
      offsetY = 0;
      // The plugin also passes the node's position (-1 when none), which the option's type leaves out.
      const { pos = -1 } = options as { pos?: number };
      const { editor } = options;
      if (pos < 0) return;
      const dom = editor.view.nodeDOM(pos);
      if (dom instanceof HTMLElement) offsetY = measureFirstLineOffset(dom);
    },
    nested: true,
    dragImageProperties: [
      'color',
      'background-color',
      'font-family',
      'font-size',
      'font-weight',
      'line-height',
      'padding',
      'border',
      'border-radius',
    ],
  });
}
