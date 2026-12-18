import { beforeAll, describe, expect, it } from 'vitest';
import { dbmlToERD } from '@/lib/dbml-converter';
import { loadDbmlCore } from '@/lib/dbml-core';
import { buildDiagramContext } from '../diagram';

const exampleDbml = (context: string) => {
  const blocks = [...context.matchAll(/```dbml\n([\s\S]*?)```/g)].map(match => match[1]);
  return blocks[blocks.length - 1];
};

describe('BUG-108 ERD context instruction matches the DBML rules', () => {
  beforeAll(async () => { await loadDbmlCore(); }, 60_000);

  it('allows Indexes for composite unique constraints instead of forbidding them', () => {
    const context = buildDiagramContext({ title: 'School', nodes: [], edges: [] })!;

    expect(context).not.toMatch(/Do not output Indexes/);
    expect(context).toContain('Indexes { (column_a, column_b) [unique] } inside the Table block');
    expect(context).not.toContain('Use sized types only when the user asks for max length');
    expect(context).toContain('default VARCHAR(255)');
  });

  it('ships an example that parses, sizes every VARCHAR, and keeps its composite unique index', () => {
    const dbml = exampleDbml(buildDiagramContext({ title: 'School', nodes: [], edges: [] })!);

    expect(dbml).not.toMatch(/VARCHAR(?!\()/);
    const { nodes, edges } = dbmlToERD(dbml);
    const addresses = nodes.find(node => node.data.name === 'addresses')!;
    const labelIndex = addresses.data.indexes?.find(index => index.is_unique && index.column_ids?.length === 2);

    expect(edges).toHaveLength(1);
    expect(labelIndex?.column_ids?.map(id => addresses.data.columns.find(column => column.id === id)?.name)).toEqual(['user_id', 'label']);
  });
});
