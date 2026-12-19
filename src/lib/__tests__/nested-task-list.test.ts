import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { createNestedTaskListPlugin, resolveNestedTaskChecks, NestedTaskItemState } from '../tiptap/nested-task-list';

const task = (pos: number, checked: boolean, children: NestedTaskItemState[] = []): NestedTaskItemState => ({
  pos,
  checked,
  children,
});

describe('resolveNestedTaskChecks', () => {
  it('checks every descendant when a parent is checked', () => {
    const child = task(2, false);
    const parent = task(1, true, [child]);

    expect(resolveNestedTaskChecks([parent, child], new Set([1]))).toEqual(new Map([[1, true], [2, true]]));
  });

  it('checks the parent when the last child is checked', () => {
    const firstChild = task(2, true);
    const lastChild = task(3, true);
    const parent = task(1, false, [firstChild, lastChild]);

    expect(resolveNestedTaskChecks([parent, firstChild, lastChild], new Set([3]))).toEqual(
      new Map([[1, true], [2, true], [3, true]]),
    );
  });
});

describe('createNestedTaskListPlugin', () => {
  // BUG-132: pasting a to-do list into a shorter document threw a RangeError and dropped the paste.
  const schema = getSchema([Document, Paragraph, Text, TaskList, TaskItem.configure({ nested: true })]);
  const paragraph = (text = '') => schema.nodes.paragraph.create(null, text ? schema.text(text) : null);
  const taskItem = (text: string, checked: boolean, nested: PMNode[] = []) =>
    schema.nodes.taskItem.create({ checked }, [paragraph(text), ...nested]);
  const taskList = (...items: PMNode[]) => schema.nodes.taskList.create(null, items);
  const stateOf = (...blocks: PMNode[]) =>
    EditorState.create({ schema, doc: schema.nodes.doc.create(null, blocks), plugins: [createNestedTaskListPlugin()] });
  const checks = (state: EditorState) => {
    const result: [string, boolean][] = [];
    state.doc.descendants(node => {
      if (node.type.name === 'taskItem') result.push([node.firstChild!.textContent, node.attrs.checked]);
    });
    return result;
  };
  const paste = (state: EditorState, ...blocks: PMNode[]) =>
    state.apply(state.tr.replaceSelection(new Slice(Fragment.from(blocks), 0, 0)).setMeta('uiEvent', 'paste'));

  const pasted = [
    paragraph('Groceries'),
    taskList(taskItem('Parent', false, [taskList(taskItem('Milk', true), taskItem('Bread', true))]), taskItem('Eggs', false)),
  ];

  it('keeps a pasted to-do list when the note is empty', () => {
    const empty = stateOf(paragraph());
    const next = paste(empty.apply(empty.tr.setSelection(TextSelection.create(empty.doc, 1))), ...pasted);

    expect(next.doc.firstChild!.textContent).toBe('Groceries');
    expect(checks(next)).toEqual([['Parent', true], ['Milk', true], ['Bread', true], ['Eggs', false]]);
  });

  it('keeps a pasted to-do list at the end of a short note', () => {
    const short = stateOf(paragraph('Hi'));
    const next = paste(short.apply(short.tr.setSelection(TextSelection.atEnd(short.doc))), ...pasted);

    expect(checks(next)).toEqual([['Parent', true], ['Milk', true], ['Bread', true], ['Eggs', false]]);
  });

  it('still checks every child when a parent is checked', () => {
    const state = stateOf(taskList(taskItem('Parent', false, [taskList(taskItem('Milk', false), taskItem('Bread', false))])));
    const next = state.apply(state.tr.setNodeMarkup(1, undefined, { checked: true }));

    expect(checks(next)).toEqual([['Parent', true], ['Milk', true], ['Bread', true]]);
  });

  it('compares a moved item with its own earlier state, not with whatever sat at its new position', () => {
    const state = stateOf(taskList(taskItem('Parent', false, [taskList(taskItem('Milk', false), taskItem('Bread', false))])));
    const tr = state.tr.setNodeMarkup(1, undefined, { checked: true });
    tr.insert(0, paragraph('X'));
    const next = state.apply(tr);

    expect(checks(next)).toEqual([['Parent', true], ['Milk', true], ['Bread', true]]);
  });
});
