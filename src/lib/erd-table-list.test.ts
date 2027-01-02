import { describe, expect, it } from 'vitest';
import { filterERDTables } from './erd-table-list';

const node = (id: string, name: string, ...columns: string[]) => ({ id, data: { name, columns: columns.map(column => ({ id: column, name: column })) } }) as any;
const nodes = [node('2', 'user_roles', 'role'), node('1', 'Users', 'email'), node('3', 'posts', 'author_id')];
const found = (search: string) => filterERDTables(nodes, search).map(({ id }) => id);

describe('filterERDTables', () => {
  it('sorts the tables by name', () => expect(found(' ')).toEqual(['3', '2', '1']));
  it('finds the name of a table in any case', () => expect(found('USER')).toEqual(['2', '1']));
  it('finds the name of a column', () => expect(found('author')).toEqual(['3']));
});
