import type { Node } from '@xyflow/react';
import type { Entity } from '@/types';
import { displayColumnDefault } from '@/lib/column-metadata';
import { isUniqueColumn } from '@/lib/sql-metadata';

export interface ErdDiffColumn {
  name: string;
  type: string;
  is_pk: boolean;
  is_nullable: boolean;
  is_unique: boolean;
  default_value: string;
}

export type ErdDiffLine =
  | { type: 'header'; tableName: string; isNew: boolean }
  | { type: 'add' | 'remove' | 'normal'; prefix: string; col: ErdDiffColumn };

function columnsByName(table?: Entity): Map<string, ErdDiffColumn> {
  return new Map((table?.columns ?? []).map(column => [column.name.toLowerCase(), {
    name: column.name,
    type: column.type,
    is_pk: !!column.is_pk,
    is_nullable: !!column.is_nullable,
    is_unique: isUniqueColumn(table!, column),
    default_value: displayColumnDefault(column),
  }]));
}

/** Compares the columns of a generated schema with the ERD it would update, one line per column. */
export function diffErdColumns(existing: Node<Entity>[], generated: Node<Entity>[]): { diffLines: ErdDiffLine[]; deletedTables: string[] } | null {
  if (generated.length === 0) return null;
  const findTable = (nodes: Node<Entity>[], name: string) => nodes.find(node => node.data.name.toLowerCase() === name.toLowerCase())?.data;
  const diffLines: ErdDiffLine[] = [];

  for (const { data } of generated) {
    const current = findTable(existing, data.name);
    diffLines.push({ type: 'header', tableName: data.name, isNew: !current });

    const before = columnsByName(current);
    const after = columnsByName(data);
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(name);
      const next = after.get(name);
      const isSame = old && next && old.type === next.type && old.is_nullable === next.is_nullable
        && old.is_unique === next.is_unique && old.default_value === next.default_value;
      if (isSame) diffLines.push({ type: 'normal', prefix: ' ', col: old });
      else {
        if (old) diffLines.push({ type: 'remove', prefix: '-', col: old });
        if (next) diffLines.push({ type: 'add', prefix: '+', col: next });
      }
    }
  }
  return { diffLines, deletedTables: existing.map(node => node.data.name).filter(name => !findTable(generated, name)) };
}
