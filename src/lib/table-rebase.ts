import type { Column, Entity } from '../types';
import { fitTableDetails } from './table-details';

export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const byId = (columns: Column[]) => new Map(columns.map(column => [String(column.id), column]));

/** The fields of `mine` that have another value in `base`. */
const editedFields = <T extends object>(mine: T, base: Partial<T> = {}) =>
  Object.fromEntries(Object.entries(mine).filter(([field, value]) => !same(value, base[field as keyof T]))) as Partial<T>;

/**
 * Moves the edits that turned `base` into `mine` onto `theirs`, a newer version of the same table. Only the edited
 * fields come from `mine`, and a column that either side deleted stays deleted. When `theirs` already has every edit,
 * the result is `theirs` itself, so that comparing the two versions finds no difference.
 */
export function rebaseTable(mine: Entity, base: Entity, theirs: Entity): Entity {
  if (theirs === base) return mine;

  const { columns: ownColumns, constraints: _constraints, indexes: _indexes, ...fields } = mine;
  const own = byId(ownColumns);
  const before = byId(base.columns);
  const now = byId(theirs.columns);

  const kept = theirs.columns.filter(({ id }) => own.has(String(id)) || !before.has(String(id)));
  const columns = [
    ...kept.map(column => {
      const edited = own.get(String(column.id));
      return edited ? { ...column, ...editedFields(edited, before.get(String(column.id))) } : column;
    }),
    ...ownColumns.filter(({ id }) => !before.has(String(id)) && !now.has(String(id))),
  ];
  // The exports follow the order of the array, so a column that was moved here moves there as well.
  if (columns.some(({ id, sort_order }) => now.has(String(id)) && now.get(String(id))!.sort_order !== sort_order)) {
    columns.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  }

  const rebased = {
    ...theirs,
    ...editedFields(fields, base),
    columns,
    ...(kept.length < theirs.columns.length && fitTableDetails(theirs, columns)),
  };
  return same(rebased, theirs) ? theirs : rebased;
}
