import { NodeResizer } from '@xyflow/react';
import { afterEach, expect, it, vi } from 'vitest';
import { elements, run } from '@/lib/testing-react';
import FlowchartNode, { type FlowchartNodeData } from './FlowchartNode';

afterEach(() => vi.unstubAllGlobals());

const draw = (FlowchartNode as unknown as { type: (props: object) => React.ReactNode }).type;
const showsFrame = async (data: Partial<FlowchartNodeData>, selected?: boolean) => {
  const { result } = await run(() => draw({ id: 'a', selected, data: { label: 'Start', shape: 'oval', color: '#22c55e', ...data } }));
  return elements(result.current).find(({ type }) => type === NodeResizer)!.props.isVisible;
};

it('shows the resize frame only on a symbol that is marked or open in the panel (ERD-014.8)', async () => {
  // `undefined` would show it, and the symbols of the export preview have none of these marks.
  expect(await showsFrame({})).toBe(false);
  expect(await showsFrame({}, false)).toBe(false);
  expect(await showsFrame({}, true)).toBe(true);
  expect(await showsFrame({ _isOpen: true })).toBe(true);
  expect(await showsFrame({ _isOpen: true, _readOnly: true }, true)).toBe(false);
});
