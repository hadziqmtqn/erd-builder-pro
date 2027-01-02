import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

// The one look of every code editor: app tokens, so it follows the theme like the code blocks in index.css.
// Languages without their own colors, such as Go, need nothing else.
const colors = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.null, t.bool, t.self], color: 'var(--syntax-keyword)' },
  { tag: [t.string, t.special(t.string), t.escape, t.character, t.regexp, t.inserted], color: 'var(--syntax-string)' },
  { tag: [t.number, t.typeName, t.className, t.namespace, t.labelName, t.atom, t.deleted], color: 'var(--syntax-number)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName)), t.macroName], color: 'var(--syntax-function)' },
  { tag: [t.comment, t.meta], color: 'var(--syntax-comment)', fontStyle: 'italic' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: 'var(--syntax-punctuation)' },
  { tag: [t.variableName, t.propertyName, t.name], color: 'var(--foreground)' },
  { tag: t.invalid, color: 'var(--destructive)' },
]);

const look = {
  '&': { backgroundColor: 'var(--inset-surface)', color: 'var(--foreground)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in oklab, var(--info) 25%, transparent)',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--muted)' },
  '.cm-activeLineGutter': { color: 'var(--foreground)' },
  '.cm-gutters': { backgroundColor: 'var(--inset-surface)', color: 'var(--muted-foreground)', border: 'none' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--muted)', border: 'none', color: 'var(--muted-foreground)' },
  '.cm-selectionMatch, &.cm-focused .cm-matchingBracket': { backgroundColor: 'color-mix(in oklab, var(--info) 15%, transparent)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in oklab, var(--warning) 25%, transparent)', outline: '1px solid var(--warning)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in oklab, var(--warning) 45%, transparent)' },
  '.cm-panels': { backgroundColor: 'var(--card)', color: 'var(--foreground)' },
  '.cm-tooltip': { backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' },
  '.cm-placeholder': { color: 'var(--muted-foreground)' },
};

const highlighting = syntaxHighlighting(colors);
const light: Extension = [EditorView.theme(look), highlighting];
const dark: Extension = [EditorView.theme(look, { dark: true }), highlighting];

export const codeEditorTheme = (resolvedTheme: string | undefined) => (resolvedTheme === 'dark' ? dark : light);
