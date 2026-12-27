import type { Column, Entity } from '../types';

/** Names with the same key are the same name, for columns and for tables. */
export const nameKey = (name: string) => name.trim().toLowerCase();

/** The name of an added column: `new_column`, or `new_column_1`, `new_column_2`, … when another column has it. */
export function newColumnName(columns: Column[]): string {
  const taken = new Set(columns.map(({ name }) => nameKey(name)));
  let name = 'new_column';
  for (let count = 1; taken.has(name); count += 1) name = `new_column_${count}`;
  return name;
}

/**
 * Takes back each new name in an edited table that another column has. That column gets its name on the canvas again,
 * or a free one when it is not there yet. Columns that share a name on the canvas already keep it, so that their table
 * can still be edited. Without such a name, the result is the edited table itself.
 */
export function takeBackDuplicateNames(edited: Entity, canvas: Entity, onRefused?: (name: string) => void): Entity {
  const canvasNames = new Map(canvas.columns.map(({ id, name }) => [String(id), name]));
  const duplicate = edited.columns.find(column => column.name !== canvasNames.get(String(column.id))
    && edited.columns.some(other => other !== column && nameKey(other.name) === nameKey(column.name)));
  if (!duplicate) return edited;

  onRefused?.(duplicate.name.trim());
  const name = canvasNames.get(String(duplicate.id)) ?? newColumnName(edited.columns);
  const columns = edited.columns.map(column => column === duplicate ? { ...column, name } : column);
  // Yet another column can have taken the name that comes back.
  return takeBackDuplicateNames({ ...edited, columns }, canvas, onRefused);
}
