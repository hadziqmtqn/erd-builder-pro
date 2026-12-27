import type { Node } from '@xyflow/react';
import { toast } from 'sonner';
import type { Entity } from '../types';
import { nameKey } from './column-names';

/**
 * Takes back a new name that another table on the canvas has: the edited table gets its name on the canvas again. Tables
 * that share a name on the canvas already keep it, so that they can still be edited. Without such a name, the result is
 * the edited table itself.
 */
export function takeBackDuplicateTableName(edited: Entity, nodes: Node<Entity>[], onRefused?: (name: string) => void): Entity {
  const canvas = nodes.find(({ id }) => id === edited.id)?.data;
  const isTaken = nodes.some(({ id, data }) => id !== edited.id && nameKey(data.name) === nameKey(edited.name));
  if (!canvas || !isTaken || edited.name === canvas.name) return edited;

  onRefused?.(edited.name.trim());
  return { ...edited, name: canvas.name };
}

export const tellDuplicateTableName = (name: string) =>
  toast.error('Duplicate Table Name', { description: `A table with the name "${name}" already exists.` });
