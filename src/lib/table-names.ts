import type { Node } from '@xyflow/react';
import { toast, type ExternalToast } from 'sonner';
import type { Entity } from '../types';
import { nameKey, newColumnName } from './column-names';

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

/** Gives a table and its columns their names on the canvas back where they were emptied, or a free name to a new column. */
export function takeBackEmptyNames(edited: Entity, canvas: Entity): Entity {
  const canvasNames = new Map(canvas.columns.map(({ id, name }) => [String(id), name]));
  const columns = edited.columns.map(column => column.name.trim()
    ? column
    : { ...column, name: canvasNames.get(String(column.id)) ?? '' });
  // One at a time, so that two new columns never get the same name.
  columns.forEach((column, index) => {
    if (!column.name && !canvasNames.has(String(column.id))) columns[index] = { ...column, name: newColumnName(columns) };
  });
  return { ...edited, name: edited.name.trim() ? edited.name : canvas.name, columns };
}

export const tellDuplicateTableName = (name: string, options: ExternalToast = {}) =>
  toast.error('Duplicate Table Name', { description: `A table with the name "${name}" already exists.`, ...options });
