import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AssistantMessageActions, type AssistantMessageActionsProps } from './AssistantMessageActions';

type View = AssistantMessageActionsProps['contentCheckType'];

const fenced = (language: string, code: string) => `Here is the change:\n\n\`\`\`${language}\n${code}\n\`\`\`\n\nClick **Append** to apply it.`;
const answers = {
  oneTable: fenced('json', '{"mutations": [{"type": "add_column", "column": {"name": "phone", "type": "VARCHAR", "is_nullable": true, "is_pk": false}}]}'),
  namedTable: fenced('json', '{"users": {"mutations": [{"type": "modify_column", "column": "email", "changes": {"type": "TEXT"}}]}}'),
  severalTables: fenced('json', '{"users": {"mutations": [{"type": "drop_column", "column": "phone"}]}, "admins": {"mutations": [{"type": "drop_column", "column": "role"}]}}'),
  dbml: fenced('dbml', 'Table users {\n  id BIGINT [pk]\n}'),
  flowchart: fenced('json', '{"nodes": [{"id": "start", "label": "Start", "type": "start"}], "edges": []}'),
  sampleData: fenced('json', '{"users": [{"id": 1, "email": "ana@example.com"}], "total": 1}'),
  ordinary: 'Which columns do you want to add, remove or modify?',
};
const strategies: Record<View, string[]> = { erd: ['append'], flowchart: ['append', 'replace'], none: ['replace', 'append'] };

const propsFor = (view: View, content: string, lastActionId: string | null = null): AssistantMessageActionsProps => ({
  content, lastActionId, contentCheckType: view, contentHandlerStrategies: strategies[view], hasContentHandler: true, msgId: '1', copiedMsgId: null,
  applyContent: vi.fn(), onCopy: vi.fn(), onOpenErdDialog: vi.fn(), onOpenFlowchartDialog: vi.fn(), onOpenNoteDialog: vi.fn(),
});
const buttons = (props: AssistantMessageActionsProps) => (
  [...renderToStaticMarkup(createElement(AssistantMessageActions, props)).matchAll(/title="([^"]+)"/g)].map(match => match[1])
);
const findButton = (node: any, title: string): any => (node?.props?.title === title ? node
  : [node?.props?.children].flat(Infinity).map(child => child && findButton(child, title)).find(Boolean));
const click = (title: string, props: AssistantMessageActionsProps) => {
  findButton(AssistantMessageActions(props), title).props.onClick();
  return vi.mocked(props.applyContent).mock.calls;
};

describe('BUG-179 Append for an Edit Columns answer', () => {
  it.each(['oneTable', 'namedTable', 'severalTables'] as const)('is shown on the ERD canvas for %s', answer => {
    expect(buttons(propsFor('erd', answers[answer]))).toEqual(['Append', 'Save as Note', 'Copy message']);
  });

  it('is hidden where the canvas cannot be edited', () => {
    expect(buttons({ ...propsFor('erd', answers.oneTable), hasContentHandler: false })).toEqual(['Save as Note', 'Copy message']);
  });

  const notes = ['Save as Note', 'Copy message'];
  const database = ['Save as Note', 'Create or update ERD from this DBML schema', 'Copy message'];
  const flowchart = ['Save as Note', 'Create or update Flowchart', 'Copy message'];
  it.each<[View, keyof typeof answers, string[]]>([
    ['erd', 'dbml', ['Append', ...notes]],
    ['erd', 'flowchart', flowchart],
    ['erd', 'sampleData', notes],
    ['erd', 'ordinary', notes],
    ['flowchart', 'severalTables', notes],
    ['flowchart', 'dbml', database],
    ['flowchart', 'flowchart', ['Replace All', 'Append', ...notes]],
    ['none', 'severalTables', notes],
    ['none', 'dbml', database],
    ['none', 'flowchart', flowchart],
  ])('leaves the buttons of the %s view for %s as they were', (view, answer, expected) => {
    expect(buttons(propsFor(view, answers[answer]))).toEqual(expected);
  });

  it.each([null, 'erd-edit-column', 'erd-generate-sql', 'erd-explain-table', 'erd-seed-data', 'grill-me'])(
    'applies an answer by what it holds when the last picked tool is %s', lastActionId => {
      expect(click('Append', propsFor('erd', answers.severalTables, lastActionId))).toEqual([[answers.severalTables, 'append', 'erd-edit-column']]);
      expect(click('Append', propsFor('erd', answers.dbml, lastActionId))).toEqual([[answers.dbml, 'append', undefined]]);
    },
  );

  it('applies the column changes of an answer that also shows the table as DBML', () => {
    // Such an example can leave columns out, and applying it would delete them.
    const answer = `${answers.severalTables}\n\n${answers.dbml}`;
    expect(click('Append', propsFor('erd', answer))).toEqual([[answer, 'append', 'erd-edit-column']]);
  });

  it('still tells the flowchart canvas which tool was picked', () => {
    expect(click('Append', propsFor('flowchart', answers.flowchart, 'flowchart-insert'))).toEqual([[answers.flowchart, 'append', 'flowchart-insert']]);
    expect(click('Replace All', propsFor('flowchart', answers.flowchart, 'flowchart-import'))).toEqual([[answers.flowchart, 'replace', 'flowchart-import']]);
  });
});
