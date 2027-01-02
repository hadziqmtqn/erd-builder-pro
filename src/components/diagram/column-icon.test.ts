import { Calendar, Hash, KeyRound, Link, List, Type } from 'lucide-react';
import { expect, it } from 'vitest';
import { columnIcon } from './column-icon';

it.each([
  [{ type: 'INT', is_pk: true, _is_fk: true }, KeyRound],
  [{ type: 'INT', is_pk: false, _is_fk: true }, Link],
  [{ type: 'decimal(10,2)', is_pk: false }, Hash],
  [{ type: 'ENUM', is_pk: false }, List],
  [{ type: 'TIMESTAMPTZ', is_pk: false }, Calendar],
  [{ type: 'VARCHAR', is_pk: false }, Type],
  [{ type: 'geometry', is_pk: false }, Type],
])('ERD-014.3 shows the role of a column before its type: %o', (column, icon) => {
  expect(columnIcon(column)).toBe(icon);
});
